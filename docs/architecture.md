# How it works

| Piece | What it does |
|---|---|
| Plugin hooks (`Stop`, `Notification`, `SessionEnd`) | Every session appends its events to `~/.remy/events.jsonl` |
| Plugin hook (`UserPromptSubmit`) | Names a session that has no name yet after a dish or ingredient (`src/sessions/kitchen-names.ts`), on its first prompt, and keeps that prompt in `~/.remy/nicknames.json` as what the session is about |
| `remy status` (`src/sessions/`) | Joins `claude agents --json`, each session's git branch and `gh pr view`. In a GitButler workspace, the branch is the one the session last named in its `but` or `gh pr create` commands ([ADR-0010](adr/0010-gitbutler-session-branch-from-its-commands.md)) |
| `src/sessions/waiting-list.ts` | Ranks what waits on you from that snapshot; the daemon keeps it as one message per workspace (`~/.remy/queue.json`) |
| `remy daemon` (`src/daemon/`) | The long-running process. Reads your messages in each workspace, tails session events, keeps the waiting list, posts the merged/ended notices itself (`src/shared/notices.ts`), runs extensions and relays the coordinator's permission prompts. Holds what it would push while the coordinator is down |
| `src/sdk/` | What extensions and a repo's `.remy/factory.ts` import: the extension API (`extension.ts`) and the pipeline helpers (`factory.ts`, imported as `remy/factory`) |
| `src/extension-host/` and `src/extensions/` | The host that runs extensions in the daemon, and the built-in ones: closing merged agents, Slack-thread tasks, agents' updates in their threads, `/queue`, the factory (`src/extensions/factory/`: the run state machine, and gh / Cloud Build / shell), and PRs tracked in Linear (`src/extensions/linear/`) |
| `remy` channel (`src/channel.ts`) | Runs inside the coordinator session only. A thin client of the daemon over `~/.remy/daemon.sock` (`src/link/`): pushes the daemon's events into the session and gives Claude `post` / `update` |
| `src/messengers/` | The Slack or Telegram bridge for each workspace, or both; each implements `Messenger` (`messenger.ts`) |
| `src/messengers/slack/` | Slack: your DM with the bot (polling or Socket Mode), plus your mentions of the bot and your 🐭 reactions in the channels it's in |
| `src/messengers/telegram/` | Telegram: your chat with your bot, read by long polling, with Slack-style formatting converted to Telegram's |
| `remy spawn` | `claude --bg -n <kitchen-name> -w <repo-and-task> --permission-mode auto "<task>"` in the chosen repo |
| `remy resume` (`src/sessions/resume.ts`) | `claude stop <id>` if it runs, then `claude --bg --resume <id> "<carry on>"`. No other options: with any, Claude Code starts a copy under a new id instead, so the session keeps the options it was spawned with |
| `src/t3/` | Optional: starts, follows, messages and closes agents as [T3 Code threads](t3.md), through the `t3` command, and on linked machines through T3's MCP endpoint |
| `coordinator.md` | The coordinator's instructions, appended to its system prompt |

Messages to other sessions go through Claude Code's built-in `SendMessage`, and to agents in T3 Code through `remy send`.
