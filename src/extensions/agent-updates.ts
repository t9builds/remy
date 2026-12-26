/**
 * Built-in: an agent Remy started reports in its own thread (the Slack thread its task came from, else its thread in
 * the DM): the end of each turn with what it said, and the PR it opens. A turn that ends on a question expects a
 * reply, and the user's replies in that thread reach the agent through the coordinator. The factory's step agents
 * report through `remy report` instead, so they stay quiet here. An agent writes Markdown, so a turn goes as Markdown,
 * which Slack renders as rich text.
 */
import type { Remy, SessionRef } from "../sdk/extension";
import { defang } from "../shared/notices";

/** Long enough for an agent's usual summary; Slack and Telegram both cut a message well before it gets long. */
const MAX_LAST = 3000;

const reportsInThread = (s: SessionRef) => s.spawned && !s.role;

/** What to post when an agent ends its turn, or undefined when it said nothing. `link`: where to open it in T3. */
export function turnText(name: string, last: string | undefined, question: string | undefined, link?: string) {
  const said = last?.trim();
  if (!said) return undefined;
  let cut = said;
  if (said.length > MAX_LAST) {
    // A question and its options come at the end, so a turn that asks keeps that part.
    let kept = question ? `…${said.slice(-MAX_LAST)}` : `${said.slice(0, MAX_LAST)}…`;
    // A cut inside a code block leaves half of it; add the missing fence, on a line of its own.
    if ((kept.match(/```/g)?.length ?? 0) % 2) kept = question ? `\`\`\`\n${kept}` : `${kept}\n\`\`\``;
    cut = `${kept}\n\n_(cut; ${link ? `[T3](${link})` : `\`claude logs ${name}\``} has all of it)_`;
  }
  const body = defang(cut);
  return question
    ? `❓ **${name}** asks:\n\n${body}\n\n_Reply here to answer${link ? `, or [open it in T3](${link})` : ""}._`
    : `**${name}** finished its turn:\n\n${body}`;
}

/** What to post when an agent's turn in T3 broke off with an error. */
export const failureText = (name: string, error: string | undefined, link: string | undefined) =>
  `⚠️ **${name}** stopped on an error:\n\n${defang(error?.trim().slice(0, MAX_LAST) || "T3 gives no reason")}\n\n_Reply "resume" to have it carry on${link ? `, or [open it in T3](${link})` : ""}._`;

export default function agentUpdates(remy: Remy) {
  remy.on("session.stopped", async ({ session, last, question, failed }) => {
    if (!reportsInThread(session)) return;
    const text = failed
      ? failureText(session.name, last, session.link)
      : turnText(session.name, last, question, session.link);
    if (!text) return;
    try {
      await remy.post(text, { session: session.name, expectReply: !!question, markdown: true });
    } catch (e) {
      // The daemon doesn't push a question for these agents, so a failed post must not lose it.
      if (!question) throw e;
      remy.log("agent-updates: posting the question failed, telling the coordinator", e);
      remy.coordinator.tell(`${session.name} finished its turn.\n\nLast message:\n${last}`, {
        kind: "agent_finished",
        workspace: session.workspace,
        session: session.name,
        cwd: session.cwd,
      });
    }
  });
  remy.on("pr.opened", async ({ session, pr }) => {
    if (!reportsInThread(session)) return;
    await remy.post(
      `*${session.name}* opened #${pr.number} ${defang(pr.title)}${pr.draft ? " (draft)" : ""}\n${pr.url}`,
      {
        session: session.name,
      },
    );
  });
}
