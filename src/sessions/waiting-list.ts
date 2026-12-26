/**
 * What waits on the user, most urgent first: the one list to read instead of a stream of messages. Built from a
 * snapshot, so it holds only what is true now; the daemon keeps it as one message per workspace, edited in place
 * (daemon/pinned-waiting-list.ts).
 */
import { aboutOf } from "./nicknames";
import type { SessionView, Snapshot } from "./snapshot";

export type WaitingItem = {
  session: string;
  sessionId: string;
  cwd: string;
  repo?: string;
  /** 0 is the most urgent. */
  rank: number;
  /** Why it waits on the user, e.g. `asks: "which table?"` or "CI failing: tests". */
  why: string;
  /** The one thing to do about it. */
  action: string;
  pr?: string;
  /** Where to open the agent in T3. */
  link?: string;
};

const MARK = ["🔴", "🟠", "🟡", "🟢", "⚪"];

const short = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replace(/\s+/g, " ").trim();

/** A line without the Markdown around it: heading, quote and list marks, and emphasis at either end. */
const unwrap = (l: string) =>
  l
    .trim()
    .replace(/^(?:(?:[#>]+|[-+*](?=\s)|[*_]+)\s*)+/, "")
    .replace(/[*_]+$/, "")
    .trim();

/** Code and URLs, whose punctuation isn't the line's own. */
const CODE_OR_URL = /`[^`]*`|https?:\/\/\S*[^\s?]/g;

/** Whether a line asks something: it ends in a question mark that isn't part of a URL or of code. */
const asks = (l: string) => /\?["'”)]*$/.test(l.replace(CODE_OR_URL, "").trim());

/**
 * A question followed by what happens once the user answers it, on one line: "Which colour? Once you tell me, I'll
 * write it down." The follow-up must say the user supplies the answer ("once you tell me", "when you
 * decide", "let me know"), so "Is the 5? Not sure, but your tests pass." and sign-offs like "Did that help? If you
 * need anything else, I'm here." don't count. Returns just the question, from the sentence it starts.
 */
function asksThenYou(l: string): string | undefined {
  // Blank out code and URLs, keeping positions, so their punctuation doesn't count.
  const plain = l.replace(CODE_OR_URL, (m) => " ".repeat(m.length));
  const cue =
    /^(?:(?:once|when|if|after|as soon as) you (?:tell|answer|reply|respond|pick|choose|decide|confirm|say|let me know)\b|let me know\b|tell me\b)/i;
  const marks = [...plain.matchAll(/\?["'”)]*\s+/g)];
  const mark = marks.findLast((m) => cue.test(l.slice(m.index + m[0].length)));
  if (!mark) return undefined;
  const before = [...plain.slice(0, mark.index).matchAll(/[.!?]["'”)]*\s+/g)].at(-1);
  return l.slice(before ? before.index + before[0].length : 0, mark.index + mark[0].trimEnd().length);
}

/**
 * The question a turn ended on: its last line that ends in a question mark, or a question on its very last line that
 * goes on to tell the user what happens once they answer.
 */
export function questionOf(last: string | undefined): string | undefined {
  const lines = (last ?? "").split("\n").map(unwrap).filter(Boolean);
  const end = lines.at(-1);
  const q = (end && !asks(end) && asksThenYou(end)) || lines.findLast(asks);
  return q ? short(q) : undefined;
}

type Reason = Pick<WaitingItem, "rank" | "why" | "action">;

/** Why an agent in T3 waits on the user, where that differs from a session of Claude Code's own (`itemOf`). */
function threadItemOf(s: SessionView): Reason | undefined {
  if (s.status === "unreachable") return { rank: 2, why: "T3 doesn't answer", action: "check that its server runs" };
  // The factory holds the run of a step agent that failed, and that is on the list.
  if (s.status === "failed" && !s.role)
    return { rank: 0, why: `failed: ${short(s.error ?? "no reason given")}`, action: 'reply "resume"' };
  if (s.status === "waiting" && s.lastEvent?.type === "permission_prompt")
    return { rank: 0, why: "wants a permission", action: "answer it in T3" };
  return itemOf(s);
}

/** Why `s` waits on the user, if it does. A session counts once, under its most urgent reason. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 25); don't add to it
function itemOf(s: SessionView): Reason | undefined {
  const pr = s.pr?.state === "OPEN" ? s.pr : undefined;
  const asked = s.lastEvent?.event === "Stop" ? questionOf(s.lastEvent.text) : undefined;
  // A picker (AskUserQuestion): Remy relays it to the agent's thread, and a reply there answers it.
  if (s.status === "waiting" && s.lastEvent?.event === "PermissionRequest")
    return { rank: 0, why: `asks: "${short(s.lastEvent.text ?? "pick an option")}"`, action: "reply to its thread" };
  // A message can't approve a permission; a background session can be resumed instead (`remy resume`), except a
  // factory agent, which `remy resume` refuses.
  if (s.status === "waiting" && s.lastEvent?.type === "permission_prompt")
    return {
      rank: 0,
      why: "wants a permission",
      action:
        s.kind !== "background"
          ? "answer it in its terminal"
          : s.role
            ? `\`claude attach ${s.name}\``
            : `reply "resume", or \`claude attach ${s.name}\``,
    };
  if (s.status === "busy") return undefined;
  if (asked) return { rank: 0, why: `asks: "${asked}"`, action: "reply to its thread" };
  if (s.status === "waiting") return { rank: 0, why: "waits for your answer", action: "reply to its thread" };
  // A factory agent reports through `remy report`, not its own PR state.
  if (s.role) return undefined;
  if (pr?.ci === "fail")
    return { rank: 1, why: `CI failing: ${pr.failing.join(", ") || "checks"}`, action: 'reply "fix CI"' };
  if (pr?.review === "CHANGES_REQUESTED")
    return { rank: 2, why: "changes requested", action: 'reply "address the review"' };
  if (pr && pr.ci !== "pending")
    return { rank: 3, why: `${pr.draft ? "draft " : ""}PR ready for you`, action: "review it" };
  if (s.spawned && !s.pr) return { rank: 4, why: "stopped without a PR", action: "check what it did" };
  return undefined;
}

export function waitingListOf(snapshot: Snapshot): WaitingItem[] {
  const items: (WaitingItem & { since: number })[] = [];
  for (const s of snapshot.sessions) {
    const it = s.kind === "t3" ? threadItemOf(s) : itemOf(s);
    if (it)
      items.push({
        ...it,
        session: s.name,
        sessionId: s.sessionId,
        cwd: s.cwd,
        repo: s.repo,
        pr: s.pr?.url,
        link: s.link,
        since: s.lastEvent?.ts ?? s.startedAt,
      });
  }
  // Within a rank, whoever has waited longest first.
  return items.sort((a, b) => a.rank - b.rank || a.since - b.since).map(({ since, ...it }) => it);
}

/** The waiting list in mrkdwn, one line per item, for the pinned message; `plain` writes links out for a terminal. */
export function formatWaitingList(items: WaitingItem[], sessions: SessionView[] = [], plain = false): string {
  const busy = sessions.filter((s) => s.status === "busy").length;
  const tail = busy ? `\n_${busy} more working on their own_` : "";
  if (!items.length) return `✅ *Nothing waits on you.*${tail}`;
  const about = new Map(sessions.map((s) => [s.sessionId, s.about]));
  const lines = items.map((it) => {
    const name = !it.pr ? it.session : plain ? `${it.session} (${it.pr})` : `<${it.pr}|${it.session}>`;
    const what = about.get(it.sessionId);
    const t3 = !it.link ? "" : plain ? ` (T3: ${it.link})` : ` · <${it.link}|T3>`;
    return `${MARK[it.rank]} *${name}* · ${it.why} → ${it.action}${t3}${what ? `\n      _${aboutOf(what, 60)}_` : ""}`;
  });
  return `*Waiting on you (${items.length})*\n${lines.join("\n")}${tail}`;
}
