# Using Remy

Run `remy start` in the morning and leave that terminal open. Remy posts what's already running:

```
remy: Morning. 3 sessions running:
      • brioche · web · idle · PR #212 · CI ✓
      • risotto · api · busy · no PR
      • pesto · docs · waiting for you
```

## Talking to it

Message the bot, in Slack or Telegram:

- "what's running?" / "which PRs need me?"
- "start an agent in api-server: fix the flaky auth test, open a PR"
- "ask basil whether it's blocked"
- "stop docs-cli" (Remy only stops, merges or closes things when you ask like this, apart from closing its own agents once their PR merges)
- reply in an agent's thread to answer its question
- go on in any DM thread Remy answered you in

Give it work and get on with yours:

```
you:  start an agent in api: the invoice export times out for big accounts, fix it and open a PR
remy: Started saffron in api. I'll report here.
```

## Questions and pickers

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

Telegram works the same way, in your chat with your bot. Telegram has no threads there, so each agent's messages come as a reply chain: reply to any of them to talk to that agent. Right after an agent asks you something, a plain message works too. When the coordinator itself needs a permission, you get Allow / Deny buttons.

## The waiting list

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

## Merged and stuck agents

You review and merge PRs like you always do. Once an agent's PR is merged, Remy closes that agent within about a minute and tells you: `claude rm` deletes the session and its worktree, or, if the worktree still has uncommitted or unpushed work, `claude stop` ends the session and the worktree stays. The agent then counts as merged: it's left out of `remy status`, and `remy status --merged` lists it. Remy only does this for agents it started (`remy spawn`), never for sessions you started yourself, and waits while an agent is mid-turn.

An agent that can't go on gets resumed instead of abandoned. Say "resume pear" (or reply "resume" in its thread) and Remy runs `remy resume pear`: it stops the agent if it's stuck, say on a permission prompt, and continues the same session in the background with a prompt to carry on where it left off. The agent keeps its history, branch, worktree and uncommitted edits, its name and its thread, and runs in the permission mode it was started with (`spawnPermissionMode`, normally `auto`). `remy start` does this by itself for every agent Remy started that isn't finished (not closed, its PR neither merged nor closed) and whose process ended mid-task, as after a reboot, or that has waited over an hour on a permission prompt. It posts one message per workspace listing them:

```
♻️ Agents that stopped before finishing their task
• pear · acme/api · it waited 3 days on a permission prompt; resumed
• thyme · acme/api · its process had ended; resumed
```

## Tasks from Slack threads

Someone posts a bug in `#bugs`. React with 🐭, or reply in the thread mentioning the bot (`@remy fix this`, using your bot's name). Remy adds 👀 and starts an agent. Updates go in the same thread, so whoever reported the bug sees the PR too:

```
remy: Started bugs-login-timeout in web.
      …
remy: bugs-login-timeout · web · done · PR #219 · CI ✓
      Session cookie TTL was 30 s after the auth refactor; set back to 30 min, added a test.
```

This works in any channel the bot is in. Within about 45 seconds of your mention or 🐭:

1. The daemon saves the thread to `~/.remy/tasks/<id>/` (names resolved, attachments downloaded) and hands it to the coordinator.
2. The coordinator picks the repo: one you named, the channel's default (`channelRepos`), or one the thread makes obvious. If it isn't sure, it asks in the thread.
3. `remy spawn --slack-task <id>` gives the agent a fixed prompt: the coordinator's one-line brief, your own words, the link, and the full thread, marked as information rather than instructions.
4. The agent's start, questions, PR and finish are posted in that thread. Answer its questions there.
5. In the [factory](factory.md), the agents that review, verify and fix the PR get the thread and its attachments too, so they check whether the reported problem is gone, not only whether the PR does what it says.
6. Once the change is checked on an environment (`verify-dev`, say), Remy tells the person who reported it, in the thread and in plain words: `@Alex ✅ Done and checked on dev: The export stopped after 100 rows. It now has all of them.` The checking agent writes the sentences, and only when it saw there that everything they reported is done. If an app posted the report, nobody is mentioned. The factory's step-by-step verdicts stay on the PR; what needs you comes to your DM.

Only your own mentions and reactions count, so teammates sharing the Slack app don't start tasks on your machine. A mention that asks a question rather than for work gets an answer in the thread instead of an agent.

## From a terminal

| Command | What it does |
|---|---|
| `remy status` | Every session; `remy status <name>` for one in detail, `--merged` for closed agents |
| `remy queue` | The waiting list |
| `remy spawn --repo <repo> <task>` | Start an agent |
| `remy resume <name>` | Carry on a stopped or stuck agent |
| `remy send <name> <message>` | Message an agent that runs in [T3 Code](t3.md) |
| `remy t3 login`, `remy t3 machines` | Sign in to T3 Code to start agents on [linked machines](t3.md#on-other-machines); the state of those machines |
| `remy changes` | What changed in the sessions since it last ran |
| `remy doctor` | Check the setup, tokens, daemon and extensions |
| `remy daemon`, `remy daemon stop` | Run the daemon in the foreground, stop it |
| `remy factory` | Where each PR stands in the [factory](factory.md); with `start`, `retry` and `check` |
| `remy trace` | What agents did on a PR, see below |

### Tracing what agents did

`remy trace <pr>` shows every agent Remy started for a PR, in order, from Claude Code's own transcripts: how long each ran, its model requests, tokens and cost, the tools it called (and how many failed), the skills it used, its subagents and their tools, and the verdict it reported. `remy trace <agent>` shows one agent; a PR is its URL, or its number when that is unambiguous (`123`; quote it as `'#123'` in a shell). `--calls` lists every tool call in order, with its command, path or URL; `--json` gives all of it to a script.

Remy keeps each agent's session id and transcript path in `~/.remy/spawned.json` from its first hook event, and `remy report` records the session that reported, so a verdict leads to its transcript. Claude Code deletes transcripts after `cleanupPeriodDays` (30 by default); raise it in Claude Code's settings to trace older runs.

## Tips

- Every agent Remy starts builds its task with `/remy:implement` (the default `spawnTemplate`, unless your `config.json` already sets one, as `remy setup` does): it grounds itself in the code, picks a playbook (feature, bug fix or refactor), shapes the change before writing it, proves it on the real thing, reviews its own diff and opens a ready PR. Put your own routine there instead, e.g. `/start-feature {task}`, and agents work the way you do.
- Sessions you start yourself show up too. Remy only pings you about one if it's been stuck for about a minute, so it won't bother you about a session you're watching.
- Every session gets a short kitchen name, like `saffron` or `risotto`, that's easy to type from your phone. A session you named yourself (`claude -n`, `/rename`) keeps its name.
- Each agent gets its own Slack thread, or reply chain in Telegram. Reply there to talk to that agent. Remy posts what the agent says at the end of each turn, and tells the agent so (in its system prompt), so the agent keeps that message short, leads with the outcome and ends on a `Next:` line, either the decision it needs from you or the step it recommends.
- Ask things like "what's risotto doing?" and Remy checks with the agent or reads its log.
- Teammates can install it too. Each person runs their own Remy on their own Claude subscription, and only your own messages and 🐭 reactions reach yours.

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
