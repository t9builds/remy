---
status: accepted
---

# Agents can run as T3 Code threads

An agent started with `claude --bg` is hard to look into and to steer from anywhere but a terminal on its machine. T3 Code shows a session as a thread, and an app linked to that machine can open it and write to it. So with `t3` in the config, `remy spawn`, Slack tasks and the factory start agents as threads on the T3 server of Remy's own machine. Without the block nothing changes.

1. **Through the `t3` command.** It talks to the running server as the same OS user and needs no login. `src/t3/` is the only code that runs it, and only `sessions/` and `remy doctor` use `src/t3/`: the daemon, the messengers and the extensions still see sessions.
2. **The thread's id is the agent's.** T3 runs Claude Code inside the thread, so the plugin's hooks fire there and `claude agents` lists the session, but only while its process lives, and T3 ends an idle one. The thread outlives it. The hook therefore writes an agent's events under its thread's id (`T3CODE_THREAD_ID`), Claude Code's own row is left out, and a `SessionEnd` there isn't the agent's end.
3. **Status comes from T3, turns from the hooks.** Each look asks T3 what its threads do. Two states are new: `failed` (the last turn broke off with an error, which no hook reports) and `unreachable` (T3 didn't answer). An unreachable agent isn't an ended one: the factory waits for it, and its PR's merge doesn't close it until T3 answers.
4. **Full access has to be allowed in words.** The command starts every thread with full access and has no option for less, while Remy's default for agents is `auto`. `"fullAccess": true` in the block says that is meant; without it no agent starts, and `remy spawn --mode` with another mode is refused.
5. **The turn report goes in the first message**, since the command takes no system prompt.
6. **Closing settles the thread.** Its history stays in T3. Remy removes the worktree and its branch itself, unless they hold work that is nowhere else. T3 doesn't settle a running thread and its command can't stop one, so Remy first interrupts the thread's Claude Code process, as Esc would.

## Considered Options

- **Follow the threads as the Claude Code sessions they contain.** Rejected. It needs almost no code, but an agent would vanish and count as ended whenever T3 ends its idle process.
- **T3's MCP endpoint instead of the command.** Not for this. It has a permission mode and an interrupt, but it needs an OAuth login in a browser. Starting agents on another machine needs it, and is a decision of its own ([ADR-0026](0026-agents-on-linked-machines.md)).
- **Take `spawnPermissionMode: "bypassPermissions"` as the consent.** Rejected. The setting also applies with `t3` off, so switching T3 off would leave agents without permission checks.
- **Message agents with `SendMessage`.** Rejected for these. It reaches a session only while its process lives, so `remy send` goes through T3, which starts the process again.

## Consequences

- Agents in T3 run without Claude Code's permission checks. Deny rules in the user's and the repo's settings still hold.
- An agent gets the environment of the T3 server, not Remy's. A Remy with a `REMY_DIR` of its own needs the server started with the same one; `remy doctor` says so.
- `claude attach` and `claude logs` don't know these agents. What Remy says about a problem with one links to its thread instead.
- `remy start` doesn't resume agents in T3. One that failed is on the waiting list, and a reply "resume" sends it on.
- The turn report can be lost when a long conversation is compacted.
- A T3 server that still runs the version from before an update refuses some commands. Its agents are then unreachable until it restarts.
