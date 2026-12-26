# Remy

<p align="center"><img src="assets/remy-cooking.svg" alt="A rat chef watching four pots on a stove, each pot an agent session: one bubbling, one with a PR ready, one waiting for input, one smoking with failed CI" width="900"></p>

Remy is a Claude Code plugin that keeps an eye on all your Claude Code sessions and talks to you in Slack or Telegram.

If you run a few agents at once, you know the routine: click through terminal tabs to see which one is done, find one that has been sitting on a question for half an hour, notice a PR went red after you'd moved on. Remy does that checking for you and messages you when something needs you.

What you get:

- A message when an agent finishes, with the PR link and CI status
- A ping when a session is stuck waiting for you. Reply in the chat and the answer goes to that session.
- A short update every 15 minutes, only if something changed
- Type "start an agent in api: fix the flaky auth test" in a DM and Remy starts one in its own worktree
- React 🐭 to a bug report in a Slack channel and an agent picks it up with the whole thread, then posts the PR back there

It runs on your laptop with your own Claude Code login. There's no server to host. In Slack it can share an app your team already has; in Telegram you make your own bot in a minute. Use one or both: work repos in the company Slack, side projects in Telegram on your phone, or the same work in both, so you can answer from your desk or your phone.

## Why

I usually have several Claude Code sessions going across a few repos, and I kept losing track of them. Starting agents was never the problem. Knowing which ones were done, stuck or broken was. I wanted one chat that knows about all of them, tells me when something needs me, and lets me answer without finding the right terminal.

Remy doesn't write code. It starts agents, checks on them and passes messages back and forth. It won't merge, close or delete anything unless you tell it to in Slack, or you turn on the [factory](#factory) for a repo and raise your own autonomy level.

## What it looks like

Run `remy start` in the morning and leave that terminal open. Remy posts what's already running:

```
remy: Morning. 3 sessions running:
      • brioche · web · idle · PR #212 · CI ✓
      • risotto · api · busy · no PR
      • pesto · docs · waiting for you
```

Give it work and get on with yours:

```
you:  start an agent in api: the invoice export times out for big accounts, fix it and open a PR
remy: Started saffron in api. I'll report here.
```

Someone posts a bug in `#bugs`. React with 🐭, or reply in the thread mentioning the bot (`@remy fix this`, using your bot's name). Remy adds 👀 and starts an agent. Updates go in the same thread, so whoever reported the bug sees the PR too:

```
remy: Started bugs-login-timeout in web.
      …
remy: bugs-login-timeout · web · done · PR #219 · CI ✓
      Session cookie TTL was 30 s after the auth refactor; set back to 30 min, added a test.
```

When an agent has a question, it comes to you. Your answer goes straight to the agent:

```
remy: saffron is asking: stream the CSV, or generate it in a background job and email a link?
you:  stream it, accounts are under 50k rows
remy: Sent to saffron.
```

When an agent asks with Claude Code's multiple-choice picker, Remy posts the options in its thread, and your reply answers the picker itself, so the agent goes on without anyone at its terminal:

```
remy: ❓ saffron asks:
      Export · How should the CSV export run?
         1. Stream it — accounts are small
         2. Background job — email a link
      Reply here with a number, or in your own words.
you:  1
remy: ✅ Stream it
```

Reply with a number, a label, several numbers for a pick-any question, or your own words; with several questions, one line each. Right after the picker is posted, a plain message that picks an option works too. A background agent's picker comes at once; one in a terminal you may be sitting at comes after 45 seconds, and answering it there first marks the message answered (rejecting it there closes it).

Instead of a message per finished agent, Remy keeps one pinned message that lists what waits on you, most urgent first, and edits it in place as things change. Read the top line and do that:

```
Waiting on you (3)
🔴 saffron · asks: "stream the CSV, or a background job?" → reply to its thread
🟠 risotto · CI failing: unit-tests → reply "fix CI"
🟢 brioche · PR ready for you → review it
2 more working on their own
```

🔴 is a question or permission, 🟠 red CI, 🟡 requested changes, 🟢 a PR ready for review, ⚪ an agent that stopped without a PR. Edits don't notify you; only questions do. Telegram pins the message; in Slack it stays where it was first posted. Send `/queue` to the bot to get the list as a fresh message at the bottom of the chat; `remy queue` prints it in a terminal.

Every 15 minutes you get a short note about merged PRs and ended sessions, if there were any. Remy writes it itself, not the coordinator, so it reads the same every time:

```
✅ saffron · api · PR #212 merged
⏹️ pesto · docs · ended · session closed
```

Everything else is on the list.

You review and merge PRs like you always do. Once an agent's PR is merged, Remy closes that agent within about a minute and tells you: `claude rm` deletes the session and its worktree, or, if the worktree still has uncommitted or unpushed work, `claude stop` ends the session and the worktree stays. The agent then counts as merged: it's left out of `remy status`, and `remy status --merged` lists it. Remy only does this for agents it started (`remy spawn`), never for sessions you started yourself, and waits while an agent is mid-turn.

An agent that can't go on gets resumed instead of abandoned. Say "resume pear" (or reply "resume" in its thread) and Remy runs `remy resume pear`: it stops the agent if it's stuck, say on a permission prompt, and continues the same session in the background with a prompt to carry on where it left off. The agent keeps its history, branch, worktree and uncommitted edits, its name and its thread, and runs in the permission mode it was started with (`spawnPermissionMode`, normally `auto`). `remy start` does this by itself for every agent Remy started that isn't finished (not closed, its PR neither merged nor closed) and whose process ended mid-task, as after a reboot, or that has waited over an hour on a permission prompt. It posts one message per workspace listing them:

```
♻️ Agents that stopped before finishing their task
• pear · acme/api · it waited 3 days on a permission prompt; resumed
• thyme · acme/api · its process had ended; resumed
```

Telegram works the same way, in your chat with your bot. Telegram has no threads there, so each agent's messages come as a reply chain: reply to any of them to talk to that agent. Right after an agent asks you something, a plain message works too. When the coordinator itself needs a permission, you get Allow / Deny buttons.

## Tips

- Every agent Remy starts builds its task with `/remy:implement` (the default `spawnTemplate`, unless your `config.json` already sets one, as `remy setup` does): it grounds itself in the code, picks a playbook (feature, bug fix or refactor), shapes the change before writing it, proves it on the real thing, reviews its own diff and opens a ready PR. Put your own routine there instead, e.g. `/start-feature {task}`, and agents work the way you do.
- Sessions you start yourself show up too. Remy only pings you about one if it's been stuck for about a minute, so it won't bother you about a session you're watching.
- Every session gets a short kitchen name, like `saffron` or `risotto`, that's easy to type from your phone. A session you named yourself (`claude -n`, `/rename`) keeps its name.
- Each agent gets its own Slack thread, or reply chain in Telegram. Reply there to talk to that agent. Remy posts what the agent says at the end of each turn, and tells the agent so (in its system prompt), so the agent keeps that message short, leads with the outcome and ends on a `Next:` line, either the decision it needs from you or the step it recommends.
- Ask things like "what's risotto doing?" and Remy checks with the agent or reads its log.
- Teammates can install it too. Each person runs their own Remy on their own Claude subscription, and only your own messages and 🐭 reactions reach yours.

## How it works

| Piece | What it does |
|---|---|
| Plugin hooks (`Stop`, `Notification`, `SessionEnd`) | Every session appends its events to `~/.remy/events.jsonl` |
| Plugin hook (`UserPromptSubmit`) | Names a session that has no name yet after a dish or ingredient (`src/sessions/kitchen-names.ts`), on its first prompt, and keeps that prompt in `~/.remy/nicknames.json` as what the session is about |
| `remy status` (`src/sessions/`) | Joins `claude agents --json`, each session's git branch and `gh pr view`. In a GitButler workspace, the branch is the one the session last named in its `but` or `gh pr create` commands ([ADR-0010](docs/adr/0010-gitbutler-session-branch-from-its-commands.md)) |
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
| `coordinator.md` | The coordinator's instructions, appended to its system prompt |

Messages to other sessions go through Claude Code's built-in `SendMessage`.

## Requirements

- macOS or Linux, Claude Code 2.1.224+, [Bun](https://bun.sh), `gh` logged in
- Claude Team/Enterprise: an admin turns on **Channels** (Organization settings → Claude Code → Channels)
- A Slack app with a bot user (an existing app works), or a Telegram bot of your own, or both

## Workspaces

A workspace is where Remy talks to you about a set of sessions: in Slack, in Telegram, or both. You can have several, for example "work" and "personal". Each session reports to one workspace: give a workspace `repos` (GitHub `owner/name`, `*` allowed) or `paths` (folders), and the workspace with neither gets everything else. Repo matching follows a repo into its worktrees, wherever they live. One coordinator serves all workspaces.

### Slack and Telegram together

A workspace with both apps works in one of three ways (`both` in the config):

| Mode | What happens |
|---|---|
| `mirror` (default) | Everything goes to both. What you write in one shows up in the other, so both read as the same conversation. Answer from either. |
| `pings` | Everything goes to the `main` app. The other gets only questions and permission prompts, so your phone buzzes when an agent needs you. |
| `follow` | Messages go to whichever app you last wrote from (`main` until you have). |

A question answered in one app stops counting as open in the other. If one of the two apps is broken (say a Slack app still waiting for approval), the workspace keeps working through the other.

A Slack workspace also picks how remy reads your DMs:

| Transport | Use when | Delay | Slack app setup |
|---|---|---|---|
| `poll` | Teammates share the Slack app | 4–15 s | Bot scopes only |
| `socket` | Only you run remy with this app | Instant | Bot scopes + Socket Mode + app-level token |

Socket Mode can't serve a shared app: Slack hands each event to any one open connection, so your DM could land on a teammate's laptop.

### Slack app

At api.slack.com/apps → your app (an existing app works):

1. **OAuth & Permissions** → **Bot Token Scopes**: `chat:write`, `im:history`, `im:read`, `im:write`. Reinstall the app and copy the bot token (`xoxb-…`).
2. **App Home** → turn on the **Messages Tab** and allow users to send messages.
3. For tasks from channel threads, also add `channels:read`, `groups:read`, `channels:history`, `groups:history`, `reactions:read`, `reactions:write`, `users:read` and `files:read`, then `/invite` the bot to the channels you want to use it in. `remy doctor` lists what's missing.
4. For `socket` only:
   - **Socket Mode** → enable.
   - **Basic Information** → **App-Level Tokens** → create one with `connections:write` (`xapp-…`).
   - **Event Subscriptions** → enable → **Subscribe to bot events** → `message.im`.

With `poll`, remy adds no event subscriptions and doesn't need Socket Mode, so anything the app already does (for example posting alerts through incoming webhooks) keeps working. Several people can share one app in `poll` mode: each remy reads only its owner's DM. Anyone holding the bot token can read every DM with the bot, so share it only within a trusted team.

### Telegram bot

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and pick a name. It replies with a token (`123456789:AA…`).
2. Run `remy setup`, choose `telegram` for the workspace and paste the token.
3. Setup asks you to open the bot and press **Start**. It reads that first message to learn your Telegram ID, so only you can talk to your remy.

Make a new bot for remy. Telegram gives a bot's messages to one program only, so a bot can't be shared with teammates, the Telegram channel plugin or another remy. Anyone can find a bot and write to it; remy ignores everyone but you.

## Install

```sh
claude plugin marketplace add t9builds/remy
claude plugin install remy@remy
```

Restart your Claude Code sessions so they load the hooks. Then, in a terminal:

```sh
~/.claude/plugins/cache/remy/remy/*/bin/remy setup   # first time; afterwards just `remy`
remy start
```

`remy setup` walks you through it: your repo folders, the prompt for spawned agents and the digest interval, then each workspace. For a workspace you pick Slack or Telegram and which repos or folders report there. Then either your Slack member ID (Slack → profile → ⋮ → Copy member ID), how to read your DMs and the bot token, or your Telegram bot token and a pairing message. Tokens are checked with Slack or Telegram before they're saved to the macOS keychain (`~/.remy/*-token.<workspace>` on Linux). Setup sends you a test message in each workspace, installs `~/.local/bin/remy` and ends with `remy doctor`. `remy setup <workspace>` edits one workspace.

`remy start` starts the daemon if it isn't running, then opens the coordinator. Accept the development-channel warning; custom channels need it during the research preview. Keep the terminal open. If one workspace is broken (say a Slack app still waiting for approval), Remy starts with the ones that work, warns you, and sends the broken one's sessions to a working workspace until you fix it (`remy setup <workspace>`, then `remy start`).

### The daemon

Slack, Telegram, session events, the waiting list, the merged/ended notices and closing merged agents live in `remy daemon`, a background process that keeps running when the coordinator exits, restarts or compacts. Messages that arrive while the coordinator is down wait in the daemon, across its own restarts too, and reach the coordinator when it's back.

`remy start` starts the daemon in the background when none is running, and restarts it when the plugin was updated or the config changed since it started. `remy setup` stops it while you set up, `remy daemon stop` stops it, and `remy doctor` shows whether it's running. Its log is `~/.remy/daemon.log`.

### Run the daemon as a service

To keep the daemon up across logins and crashes, let launchd or systemd run it. Both use the `~/.local/bin/remy` command that `remy setup` installs, which always runs the installed plugin, and the `PATH` of the shell you run this in, so `bun`, `claude` and `gh` are found.

macOS (launchd):

```sh
cat > ~/Library/LaunchAgents/remy.daemon.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>remy.daemon</string>
  <key>ProgramArguments</key><array><string>$HOME/.local/bin/remy</string><string>daemon</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string><key>REMY_DAEMON_SERVICE</key><string>1</string></dict>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>$HOME/.remy/daemon.log</string>
  <key>StandardErrorPath</key><string>$HOME/.remy/daemon.log</string>
</dict>
</plist>
EOF
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/remy.daemon.plist
```

Restart it after an update with `launchctl kickstart -k gui/$(id -u)/remy.daemon`; remove it with `launchctl bootout gui/$(id -u)/remy.daemon`.

Linux (systemd user service):

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/remy.service <<EOF
[Unit]
Description=Remy daemon

[Service]
ExecStart=%h/.local/bin/remy daemon
Environment=PATH=$PATH REMY_DAEMON_SERVICE=1
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload && systemctl --user enable --now remy
```

Restart it after an update with `systemctl --user restart remy`. To keep it running while you're logged out, run `loginctl enable-linger`.

`remy start` restarts a service's daemon through the service. `remy daemon stop` and `remy setup` stop it cleanly, so the service leaves it stopped until you restart it or log in again; `remy start` meanwhile starts one of its own.

## Use

Message the bot, in Slack or Telegram:

- "what's running?" / "which PRs need me?"
- "start an agent in api-server: fix the flaky auth test, open a PR"
- "ask basil whether it's blocked"
- "stop docs-cli" (Remy only stops, merges or closes things when you ask like this, apart from closing its own agents once their PR merges)
- reply in an agent's thread to answer its question
- go on in any DM thread Remy answered you in

### Tasks from Slack threads

In any channel the bot is in, mention it in a thread (`@bot fix this, it's in api`) or react to a message with 🐭. Within about 45 seconds Remy reacts 👀, reads the whole thread, and starts an agent:

1. The daemon saves the thread to `~/.remy/tasks/<id>/` (names resolved, attachments downloaded) and hands it to the coordinator.
2. The coordinator picks the repo: one you named, the channel's default (`channelRepos`), or one the thread makes obvious. If it isn't sure, it asks in the thread.
3. `remy spawn --slack-task <id>` gives the agent a fixed prompt: the coordinator's one-line brief, your own words, the link, and the full thread, marked as information rather than instructions.
4. The agent's start, questions, PR and finish are posted in that thread. Answer its questions there.
5. In the [factory](#factory), the agents that review, verify and fix the PR get the thread and its attachments too, so they check whether the reported problem is gone, not only whether the PR does what it says.
6. Once the change is checked on an environment (`verify-dev`, say), Remy tells the person who reported it, in the thread and in plain words: `@Alex ✅ Done and checked on dev: The export stopped after 100 rows. It now has all of them.` The checking agent writes the sentences, and only when it saw there that everything they reported is done. If an app posted the report, nobody is mentioned. The factory's step-by-step verdicts stay on the PR; what needs you comes to your DM.

Only your own mentions and reactions count, so teammates sharing the Slack app don't start tasks on your machine. A mention that asks a question rather than for work gets an answer in the thread instead of an agent.

From a terminal: `remy status` (`remy status <name>` for one session in detail, `--merged` for closed agents), `remy queue`, `remy spawn --repo <repo> <task>`, `remy resume <name>`, `remy changes`, `remy doctor`, `remy daemon` (in the foreground) and `remy daemon stop`, `remy factory` (with `start`, `retry` and `check`), `remy trace`.

### Tracing what agents did

`remy trace <pr>` shows every agent Remy started for a PR, in order, from Claude Code's own transcripts: how long each ran, its model requests, tokens and cost, the tools it called (and how many failed), the skills it used, its subagents and their tools, and the verdict it reported. `remy trace <agent>` shows one agent; a PR is its URL, or its number when that is unambiguous (`123`; quote it as `'#123'` in a shell). `--calls` lists every tool call in order, with its command, path or URL; `--json` gives all of it to a script.

Remy keeps each agent's session id and transcript path in `~/.remy/spawned.json` from its first hook event, and `remy report` records the session that reported, so a verdict leads to its transcript. Claude Code deletes transcripts after `cleanupPeriodDays` (30 by default); raise it in Claude Code's settings to trace older runs.

## Config

`~/.remy/config.json`. If it has a syntax error, `remy start`, `remy setup` and the other commands that need it stop and say so, and leave the file as it is:

| Key | Default | Meaning |
|---|---|---|
| `workspaces` | | Slack workspaces and Telegram chats, see below |
| `repoRoots` | `["~/Repositories"]` | Where `remy spawn --repo <name>` looks |
| `spawnTemplate` | `/remy:implement {task}` | Prompt for spawned agents, e.g. `/start-feature {task}` |
| `spawnPermissionMode` | `auto` | Permission mode for spawned agents |
| `spawnWorktree` | `true` | Give each spawned agent its own worktree |
| `digestMinutes` | `15` | Minutes between notices of merged PRs and ended sessions |
| `coordinatorName` | `remy` | Session name of the coordinator |
| `coordinatorCompactPct` | `50` | Context-window percentage (1–100) at which the coordinator compacts; `0` keeps Claude Code's default, and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` set in your shell wins |
| `triggerEmoji` | `mouse` | Reacting with this emoji (Slack name) starts a task, like a mention |
| `tickSeconds` | `60` | Seconds between looks at the sessions and their PRs, which raise extension events |
| `extensions.repos` | `[]` | Repos whose `.remy/extensions` run in your daemon: paths, or names under `repoRoots` |
| `extensions.packages` | `[]` | Extension packages installed in `~/.remy` |
| `extensions.disabled` | `[]` | Extensions not to load, by name, built-in ones included |
| `autonomy` | `notify` | The most you let the [factory](#factory) do with your changes: `notify`, `verify`, `merge`, `deploy-dev` or `deploy-prod` |
| `maxFactoryAgents` | `5` | Factory agents (verifiers, checks, fixers) running at once on your subscription |
| `models` | see [Models](#models) | Model and effort of each kind of session Remy starts |

Each workspace:

| Key | Meaning |
|---|---|
| `name` | Short label, e.g. `work`; names its tokens and state files |
| `repos` | GitHub repos whose sessions report here, e.g. `["acme-corp/*"]`; checked first |
| `paths` | Folders whose sessions report here |
| `slack.userId` | Your Slack member ID there; only this user can talk to your remy |
| `slack.transport` | `poll` or `socket` |
| `slack.channelRepos` | Default repo per channel for thread tasks, e.g. `{ "bugs": "api" }` |
| `slack.trustedApps` | Slack app IDs whose posts as you count as yours; Remy ignores other apps' posts in your name. `verify-remy` drives Slack this way |
| `telegram.userId` | Your Telegram user ID, set by pairing in `remy setup`; only this user can talk to your remy |
| `both` | With Slack and Telegram: `mirror` (default), `pings` or `follow` |
| `main` | The app that gets everything with `pings`, and the one `follow` starts with: `slack` (default) or `telegram` |
| `linear.team` | Track this workspace's PRs in [Linear](#linear): the key of the team new issues go to, e.g. `ENG` |
| `linear.states` | The Linear state for each phase of a PR, by name; see [Linear](#linear) |
| `autoPickup` | Start the factory on your own new PRs without asking; see [Auto-pickup](#auto-pickup) |

Leave out both `repos` and `paths` for the catch-all workspace. Configs from before 0.6, with flat `slackUserId` / `messenger` fields, are read as before.

```json
{
  "workspaces": [
    {
      "name": "work",
      "repos": ["acme-corp/*"],
      "slack": { "userId": "U012ABC", "transport": "poll" },
      "telegram": { "userId": 123456789 },
      "both": "pings",
      "main": "slack"
    },
    { "name": "personal", "telegram": { "userId": 123456789 } }
  ]
}
```

Each workspace with Telegram needs a bot of its own (`remy doctor` flags two sharing one), so the example above uses two bots.

A path covers the folder and everything inside it, not sibling folders that share its prefix, so prefer `repos` when worktrees sit next to the main checkout. Tokens can also come from `REMY_SLACK_BOT_TOKEN_<WORKSPACE>`, `REMY_SLACK_APP_TOKEN_<WORKSPACE>`, `REMY_TELEGRAM_BOT_TOKEN_<WORKSPACE>` and `REMY_LINEAR_TOKEN_<WORKSPACE>`.

## Extensions

Everything Remy does beyond relaying messages, tracking sessions and keeping the waiting list is an extension: a TypeScript module that reacts to Remy's events and acts through its API. Remy's own behaviors are built-in extensions written against the same API (`src/extensions/`): `merged-cleanup` closes agents whose PR merged, `slack-tasks` hands tasks from Slack threads to the coordinator, `agent-updates` posts in each agent's thread what it said at the end of every turn, rendered as Markdown, and the PR it opened, `queue` answers `/queue`, `factory` runs [pipelines](#factory), and `linear` tracks your PRs in [Linear](#linear). Turn one off with `extensions.disabled` and write your own instead.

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
| `pr.opened`, `pr.ready`, `pr.ci`, `pr.merged` | A session's PR opened, left draft, finished CI (pass or fail), merged |
| `factory.run` | The factory's run of a PR started, moved to another step, waits for you, merged or ended: its `state` (`running`, `held`, `done`), `step` and `merged` |
| `message` | You wrote in a workspace, or started a task from a Slack thread |
| `tick` | Every `tickSeconds`, after Remy looked at the sessions again |

| Actions | |
|---|---|
| `post(text, { workspace, session, thread, expectReply, markdown })` | Post to you; with `session`, in that agent's thread (the Slack thread its task came from, else its DM thread). Text is Slack mrkdwn; with `markdown`, standard Markdown, which Slack renders as rich text (headings, lists, tables, code) |
| `tellReporter(slackTask, text)` | Post in the Slack thread a session's `slackTask` came from, mentioning whoever reported the problem. Others read along there |
| `ask(question, { session, signal? })` | Ask you and wait: it's on the waiting list until you reply in its thread, and the reply goes to the extension, not the coordinator. Aborting `signal` withdraws the question: it leaves the list, the promise rejects, and a later reply is an ordinary message |
| `spawn({ repo, task, slackTask })`, `close(session)` | Start an agent, close a session. `slackTask`, a session's own, starts it for the same [Slack thread](#tasks-from-slack-threads) |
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

### Models

Every Claude Code session Remy starts gets `--model` and `--effort`, chosen by the step it is for, so none runs on whatever your Claude Code defaults to:

| Step | Session | Model | Effort |
|---|---|---|---|
| `implement` | An agent you, the coordinator or a Slack task start (`remy spawn`), and a fix you accept from the factory | `opus` | `high` |
| `review` | The factory's review step | `opus` | `high` |
| `fix` | The factory's fixer | `opus` | `high` |
| `verify`, `verify-local`, `verify-dev` | The factory's verify steps | `opus` | `medium` |
| `resolve` | The factory's conflict resolver (merge or rebase) | `sonnet` | `medium` |
| `coordinator` | The coordinator `remy start` runs; `remy start --model …` or `--effort …` wins | `sonnet` | `medium` |
| `default` | Any other factory step, by its name in `factory.ts` (e.g. `release-check`) | `opus` | `high` |

Change them with `models` in `~/.remy/config.json`, and per repo with `models` in its [`.remy/factory.ts`](#factory). Each setting names a step, or `default` for the steps it doesn't name, and takes a `model` (an alias such as `opus` or `sonnet`, or a full model name) and an `effort` (`low`, `medium`, `high`, `xhigh` or `max`), either or both:

```json
{
  "models": {
    "verify-dev": { "model": "sonnet" },
    "coordinator": { "model": "opus", "effort": "low" }
  }
}
```

The repo's `factory.ts` wins over yours, which wins over the table above, a field at a time: a repo that sets only `effort` for `review` keeps your model for it. In each, a step's own setting comes before its `default`. A mistake (an effort that isn't one of the five, an unknown setting) fails the session's start with the setting named, rather than falling back; a factory.ts's is reported as for the rest of it. `remy status --json` shows each agent's `model` and `effort`, `remy factory --json` the run's current agent's, and every `remy report` line in `~/.remy/reports.jsonl` the reporting agent's. A session resumed with `remy resume` keeps what it was started with.

## Factory

The factory is a built-in extension that takes a change from "the agent says it's done" to verified on production. No person reviews the code by default. Agents that didn't write a change verify it at every point where it moves on, and you're asked only for judgment calls.

Each repo defines its pipeline in `.remy/factory.ts`, committed with the code:

```ts
import { action, agent, defineFactory, gate, wait } from "remy/factory";

export default defineFactory({
  autonomy: "deploy-prod", // the most the team allows
  environments: {
    dev: { detector: "cloudbuild", project: "acme-dev", url: "https://dev.acme.example" },
    prod: { detector: "command", check: "./scripts/deployed.sh prod {sha}", deploy: "./scripts/deploy.sh prod {sha}" },
  },
  steps: [
    agent("review", { skill: "/remy:review", repeat: "until-clean", maxRounds: 3 }),
    gate("merge", { maxLines: 400, protect: ["migrations/**"] }),
    action("merge"),
    wait("deploy", { env: "dev" }),
    agent("verify-dev", { skill: "/remy:verify", env: "dev" }),
    agent("release-check", { skill: "/remy:release-check", onHold: "ask-human" }),
    action("deploy", { env: "prod" }),
    wait("deploy", { env: "prod" }),
    agent("verify-prod", { skill: "/remy:verify", env: "prod", onFail: "notify-author" }),
    action("notify"),
  ],
});
```

| Step | Done by | What it does |
|---|---|---|
| `agent(name, { skill })` | a fresh agent running the skill | Works on the PR in its own worktree and finishes with `remy report <name> pass\|fail\|fixed --pr <url> --summary "…"`. After the merge, a step with `env` may add `--for-reporter "…"` to a pass, which Remy posts to [whoever reported the problem](#tasks-from-slack-threads). `fixed` with `repeat: "until-clean"` hands the step to another fresh agent once CI is green on the fixes. Up to `maxRounds` (default 3) rounds may fix; the last one's fixes get one more round that checks them, and a `fixed` there waits for you. `fail` goes to the fixer before the merge (`onFail: "fix"`, the default; after the merge it waits for you), waits for you (`"hold"`), asks you whether to go on (`"ask-human"`, or `onHold`), or tells you at once and offers a fix (`"notify-author"`; the offer lapses after 3 days unanswered) |
| `wait("ci")`, `wait("deploy", { env })` | Remy | CI green on the PR's head; the merge commit deployed, seen by Cloud Build (`detector: "cloudbuild"`) or a `check` command that exits 0 |
| `gate(name, { maxLines, protect })` | Remy | Changed lines, protected paths, CI, and that each verdict covers the PR's current head; new commits send the PR back to the step that hasn't seen them |
| `action("merge" \| "deploy" \| "notify")` | Remy | Merges with `gh pr merge --match-head-commit`, runs the environment's `deploy` command, tells you the change is through (not for a change from a [Slack thread](#tasks-from-slack-threads)) |

Any skill can be an agent step: Remy adds the PR, the rules and the `remy report` line to its prompt, and reads only that report, never the agent's text. Remy ships default skills, so a pipeline works before you bring your own:

| Skill | What it does |
|---|---|
| `/remy:review` | Bugs first. Three reviewers in parallel, each through one lens: flow (does it do what it should, also when it fails or runs twice), reach (does it fit what it meets outside the diff: the values an API really sends, callers, stored data) and upkeep (the repo's own rules, design, tests, docs, and the app run for real). The verifier checks each finding against the code, hands the bugs and the few other findings worth a change to a fixer agent, pushes, and records the review on the PR: a summary, and a thread on each finding's line, resolved with how it was fixed or decided. Smaller test, doc and design findings are listed, not fixed. It also answers open comments from other reviewers, such as Codex or Devin. With `repeat: "until-clean"`, a fresh round reviews every fix |
| `/remy:verify` | Runs the change: on an environment after a deploy, or from the PR's checkout before the merge (an agent step without `env`), and posts its evidence on the PR |
| `/remy:fix` | The fixer, not a step: reproduces red CI or a step's failure, fixes the root cause with a test, runs every check, pushes, and records the fix on the PR |
| `/remy:resolve` | The conflict resolver, not a step: brings a PR that conflicts with its base up to date, resolving each conflict by what both sides' commits and the PR meant, runs every check, pushes, and records how on the PR |
| `/remy:release-check` | Decides whether a verified change can go to production on its own |
| `/remy:implement` | Not a step: how an agent Remy starts builds its task, so the review finds little. Grounds itself in the repo's rules and code, follows a playbook for a feature, a bug fix (reproduce, failing test first, root cause) or a refactor (pin the behavior, subtract first), shapes the change before writing it, proves it on the real thing, reviews its own diff against the reviewers' lenses and opens a ready PR. The default `spawnTemplate` |
| `/remy:create-verification-skill` | Not a step: run it once in a repo to write the repo's own `verify-<app>` skill, which launches the app, drives it like a user and captures evidence. `/remy:review` and `/remy:verify` follow it when it's there |

Before the merge, a failure doesn't wait for you. Red CI (at `wait("ci")`, a gate, or after an agent's fixes) and a step's `fail` go to a fixer agent, which fixes the cause, pushes, and the pipeline runs again from its first step, so a fresh review checks the fix. You're asked only when the fixer says the fix needs your call, or the run has used `maxRounds` fixes and still fails. Set it with `fixer` next to `steps`: `fixer: { skill: "/our-fix", instructions: "…", maxRounds: 3, timeoutMinutes: 60 }` (all optional), or `fixer: false` to hold every failure for you. An agent step can't be called `fix`: that is the name the fixer reports as.

Remy keeps a PR mergeable while it's in the factory. When the PR conflicts with its base (GitHub says `mergeable: CONFLICTING` or `mergeStateStatus: DIRTY`), a resolver agent brings it up to date before anything else runs on it, and the pipeline runs again from its first step on the result. The base can be the trunk or another PR's branch. The resolver merges the base in by default, so nothing is force-pushed and a concurrent push is never lost. Set `conflicts: { strategy: "rebase" }` to rebase instead, pushed with `--force-with-lease` on the head it started from. The resolver starts only when no other factory agent still works on the PR. In a stack, the lowest PR that conflicts goes first, and the PRs above it are checked again on its new head. While GitHub is still working out whether a PR merges cleanly (`UNKNOWN`, just after a push to it or its base), the gate and the merge wait. When the resolver finds nothing to resolve but GitHub still says the PR conflicts, that head isn't sent to the resolver again while its base doesn't move; the gate and the merge still check, and hold it for you if GitHub keeps saying so. You're asked only when a conflict needs a product decision (the resolver's question is on the waiting list), or the run has used `maxRounds` resolutions (finding nothing to resolve doesn't count as one). Set it with `conflicts` next to `steps`: `conflicts: { strategy: "merge", skill: "/our-resolve", instructions: "…", maxRounds: 3, timeoutMinutes: 60 }` (all optional), or `conflicts: false` to have the gate hold a conflicting PR for you. An agent step can't be called `resolve`.

To run a step on another model or effort in this repo, whoever runs it, set `models` next to `steps`, by step name, `fix`, `resolve` or `default`: `models: { review: { effort: "max" }, "verify-dev": { model: "sonnet" } }`. It wins over each person's own `models` ([Models](#models)).

Any factory agent whose push is rejected because the branch moved (its author pushed, or someone rebased it) fetches the new head, replays its own commits onto it, runs the checks again and pushes again. It never force-pushes, and it doesn't hand you a patch to apply.

The defaults judge a change by the repo's own written rules (`AGENTS.md` or `CLAUDE.md`, ADRs, lint and dependency rules), so most teams shape them by writing those down. To steer one step, add `instructions` (`agent("review", { skill: "/remy:review", instructions: "Migrations need a rollback." })`). To replace one, name your own skill or a skill pack's: `agent("review", { skill: "/our-review" })`.

How far Remy goes on its own is the lower of the repo's `autonomy` and yours in `~/.remy/config.json`. A teammate who clones a repo set to `deploy-prod` gets `notify` until they raise their own:

| Level | Remy does |
|---|---|
| `notify` | nothing in the factory; it only reports, as without one |
| `verify` | runs the agent, wait and gate steps; asks you before it merges |
| `merge` | merges verified changes |
| `deploy-dev` | deploys verified changes to dev |
| `deploy-prod` | promotes to production after dev verification |

A step above your level is asked for: reply `yes` in its thread and Remy does it, or merge the PR yourself and the run carries on after the merge. A held run, such as a gate that stops it, a failure the fixer couldn't fix, or an agent that stopped without reporting, is on the waiting list with its reason. Decide, then `remy factory retry <pr>` runs the step again. New commits restart a held run, unless they are the fixes its last agent reported. A step agent's verdict that lands after the run stopped waiting for it (it ran past the step's timeout, or stopped without reporting) is still taken and the run carries on from it, unless the PR was closed or merged without the factory, new commits already restarted the run, or it is a `pass` that names a commit other than the one the run was checking.

The factory runs only in repos listed in `extensions.repos`, and only on PRs of sessions on your machine, so two teammates' Remys never act on each other's changes. For a PR no session of yours is on, such as one pushed by hand, `remy factory start <pr>` (a URL, number or branch) starts its run. Start it again after new commits if it was held. Sessions sharing a [GitButler](https://gitbutler.com) workspace each get the PR of the branch they named, so one session's PR never runs as another's. Step agents, fixers and resolvers count against `maxFactoryAgents`, and new ones pause for half an hour when Claude Code reports a usage limit. `remy factory` (or `/factory` in the chat) shows where each PR stands. `remy factory check` validates a repo's `factory.ts` (including `fixer`, `conflicts` and `models`) and shows the autonomy that applies and how conflicts are resolved.

### Auto-pickup

To have the factory take every new PR of yours without `remy factory start`, give the workspace runs should report to an `autoPickup` block. `{}` uses the defaults:

```json
{ "name": "work", "repos": ["acme-corp/*"], "autoPickup": {} }
```

Every `pollIntervalMinutes`, the daemon lists each author's open PRs in the factory repos with `gh pr list`, and starts each one opened less than `maxAgeHours` ago, the same way `remy factory start` does. No message is posted and nothing is asked. A PR the factory knows already, running or finished, isn't started again, nor one auto-pickup started before, also after a restart. Older PRs are never started on their own, so turning it on doesn't sweep up your backlog.

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` turns it off and keeps the settings |
| `authors` | the login `gh` is signed in as | GitHub logins whose PRs are picked up |
| `repos` | every repo in `extensions.repos` with a `.remy/factory.ts` | GitHub repos to watch, as `owner/name`; each must be in `extensions.repos` |
| `maxAgeHours` | `24` | Only PRs opened less than this long ago; the window rolls with each poll |
| `skipDrafts` | `true` | A draft is picked up once it's marked ready, if still inside the window; `false` starts drafts too, and the gate holds them until ready |
| `pollIntervalMinutes` | `5` | Minutes between looks at GitHub |

A PR that a session of yours has is left to the session's own run, which starts when the PR is ready. A repo whose factory is missing, doesn't load or is at `notify` is skipped (logged once), and looked at again each poll. A failed `gh` is logged and tried at the next poll. While `~/.remy/autopickup-disabled` exists, auto-pickup doesn't poll. `remy factory` shows when it last looked and what it started, and `~/.remy/daemon.log` has each start and skip. See [ADR-0018](docs/adr/0018-factory-auto-pickup.md).

Coming from an external watcher script that ran `remy factory start` on a timer: on its first run, auto-pickup takes the PR URLs listed in `~/.remy/autopickup-state.json` (`{"enrolled": [...]}`) as already started. Stop the watcher before you restart the daemon with `autoPickup` set, so the two don't both start the same PR.

## Linear

Give a workspace `linear` settings (`remy setup` asks, along with a [personal API key](https://linear.app/settings/account/security)) and every PR a session of yours opens there gets a Linear issue:

1. Remy uses the issue that already has the PR attached, for example by Linear's GitHub integration. If there is none, it uses an issue the branch, title or body names (`ENG-123`, as in Linear's branch names `tom/eng-123-fix-login`). If neither exists, it creates an issue in `linear.team`, titled after the PR, described by the agent's task, and assigned to you.
2. Remy attaches the PR to the issue, assigns the issue to you if nobody has it, and posts its link in the session's thread.
3. The issue moves forward as the PR goes:

| Phase | When | Default state |
|---|---|---|
| `working` | The PR is a draft | In Progress |
| `review` | The PR is ready, or in the [factory](#factory) | In Review |
| `merged` | Merged, with factory steps still to go (a deploy, a check on production) | none: it stays in review |
| `done` | Merged, and the factory's run, if any, is through | Done |
| `closed` | Closed without a merge | Canceled, for an issue Remy created; one it found stays where it is |

```json
{ "name": "work", "repos": ["acme-corp/*"], "linear": { "team": "ENG", "states": { "merged": "Deploying" } } }
```

`linear.states` names your team's states per phase; `""` leaves the issue where it is in that phase. Remy never moves an issue back, nor one someone completed or canceled. A found issue may be shared by several PRs, or continued by another, so a PR closed unmerged cancels only an issue Remy created. Factory agents' PRs and PRs started with `remy factory start` don't get an issue. See [ADR-0017](docs/adr/0017-prs-tracked-in-linear.md).

## Limits

- A message from another session can't approve a permission prompt. When a background agent waits on one, reply "resume" to have it carry on in its own mode and find another way, or `claude attach <name>` to answer the prompt. Spawned agents run in auto mode, so this is rare. Pickers are the exception: you answer them from the chat.
- A picker that waits while the daemon restarts is left to the terminal.
- A resumed agent keeps the permission mode it was started with: Claude Code can't change a session's options without starting a copy. A factory agent isn't resumed; `remy factory retry <pr>` runs its step again.
- The coordinator's own permission prompts are relayed to the chat: reply `yes <id>` or `no <id>`, or tap the buttons in Telegram.
- With `poll`, Slack replies arrive within about 4 seconds while you're chatting and 15 seconds when idle. Slack allows about 50 reads a minute per app, shared by everyone using it, which is enough for 3–4 active people. `socket` is instant.
- The coordinator's own permission prompts go to the workspace you last wrote from (the catch-all until you've written).
- Sessions that aren't in a git checkout (for example started in `~/Repositories` itself) show without a repo or PR.
- Channel tasks are polled every 45 seconds. A mention is found when its thread's first message is among the channel's latest 100; a 🐭 is found anywhere through `reactions.list`.
- Telegram is your private chat only: no tasks from groups, and Remy reads text, not photos or voice messages.
- Custom channels are a Claude Code research preview and may change.

## Develop

```sh
bun install
bun run check   # types, lint and format, module boundaries, unused code, copy-pasted code, tests, and dist/ matching the source
bun run build   # bundles src/channel.ts and src/cli.ts (which runs the daemon) into dist/, which is committed
bun src/cli.ts status   # run the CLI from source
```

Where code goes and which module may import which: [AGENTS.md](AGENTS.md).

Remy runs its own factory on its PRs: [.remy/factory.ts](.remy/factory.ts). To use it, add this repo to `extensions.repos` and raise your `autonomy` to `merge` in `~/.remy/config.json`.

## Credits

The review lenses, the reviewer prompt and the judgment of findings, the playbooks and principles of `/remy:implement`, and `/remy:create-verification-skill` are adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT). Its license is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
