# Extensions

Everything Remy does beyond relaying messages, tracking sessions and keeping the waiting list is an extension: a TypeScript module that reacts to Remy's events and acts through its API. Remy's own behaviors are built-in extensions written against the same API (`src/extensions/`): `merged-cleanup` closes agents whose PR merged, `slack-tasks` hands tasks from Slack threads to the coordinator, `agent-updates` posts in each agent's thread what it said at the end of every turn, rendered as Markdown, and the PR it opened, `queue` answers `/queue`, `factory` runs [pipelines](factory.md), and `linear` tracks your PRs in [Linear](linear.md). Turn one off with `extensions.disabled` and write your own instead.

```ts
// ~/.remy/extensions/red-ci.ts
import type { Remy } from "<remy plugin folder>/src/sdk/extension";

export default (remy: Remy) => {
  remy.on("pr.ci", async ({ session, pr }) => {
    if (pr.ci === "fail" && session.spawned) await remy.post(`🟠 *${session.name}*: CI failed on <${pr.url}|#${pr.number}>`, { session: session.name });
  });
  remy.registerCommand("standup", { description: "What my agents did today", run: () => remy.sessions().map((s) => s.name).join(", ") });
};
```

| Events | |
|---|---|
| `session.started`, `session.asks`, `session.stopped`, `session.ended` | A session appeared, waits for you (a question, or blocked on input), ended its turn (with its last message, and the question if it ended on one), is gone |
| `session.reported` | A factory step's agent on [another machine](t3.md#on-other-machines) handed in its verdict |
| `pr.opened`, `pr.ready`, `pr.ci`, `pr.merged` | A session's PR opened, left draft, finished CI (pass or fail), merged |
| `factory.run` | The factory's run of a PR started, moved to another step, waits for you, merged or ended: its `state` (`running`, `held`, `done`), `step` and `merged` |
| `message` | You wrote in a workspace, or started a task from a Slack thread |
| `tick` | Every `tickSeconds`, after Remy looked at the sessions again |

| Actions | |
|---|---|
| `post(text, { workspace, session, thread, expectReply, markdown })` | Post to you; with `session`, in that agent's thread (the Slack thread its task came from, else its DM thread). Text is Slack mrkdwn; with `markdown`, standard Markdown, which Slack renders as rich text (headings, lists, tables, code) |
| `tellReporter(slackTask, text)` | Post in the Slack thread a session's `slackTask` came from, mentioning whoever reported the problem. Others read along there |
| `ask(question, { session, signal? })` | Ask you and wait: it's on the waiting list until you reply in its thread, and the reply goes to the extension, not the coordinator. Aborting `signal` withdraws the question: it leaves the list, the promise rejects, and a later reply is an ordinary message |
| `spawn({ repo, task, slackTask })`, `close(session)` | Start an agent, close a session. `slackTask`, a session's own, starts it for the same [Slack thread](usage.md#tasks-from-slack-threads) |
| `waitingList.add(entry)`, `waitingList.remove(key)`, `waitingList.text(workspace)` | Put something on the waiting list, take it off, read the list |
| `coordinator.tell(text)` | Hand something to the coordinator for a turn |
| `registerCommand(name, { description, run })` | Answer `/name` in any workspace, without the coordinator |
| `state.get` / `state.set` | A small JSON store of the extension's own (`~/.remy/state/`) |
| `emit(event, payload)` | Raise an event for every extension, as the factory raises `factory.run` |
| `token(workspace, "linear")` | A workspace's token for a service, as `remy setup` stored it |
| `sessions()`, `trustedRepos()`, `log(…)` | Sessions as last seen; the repos in `extensions.repos` that were found; write to the daemon's log |

Extensions load from three places:

| Folder | Whose |
|---|---|
| `~/.remy/extensions/` | yours: each `*.ts` file, or folder with an `index.ts` |
| `<repo>/.remy/extensions/` | the team's, versioned with the code; only for repos listed in `extensions.repos` |
| packages in `extensions.packages` | anyone's; install them with `cd ~/.remy && bun add <package>` |

An extension runs in the daemon with your tokens and can post, start agents and close them. Installing one is a trust decision, like adding a dependency with write access, which is why a repo's extensions run only once you list the repo. `remy doctor` shows which extensions loaded and why any failed; restart the daemon after adding or changing one (`remy daemon stop`, then `remy start`, or restart its service).
