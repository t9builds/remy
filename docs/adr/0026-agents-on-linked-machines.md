---
status: accepted
---

# Agents can start on another machine, and T3 carries their verdict back

The machine Remy runs on is often a small one that is always on, and too slow for several agents at once. The user's faster machines are asleep part of the day. T3 Code links machines, so with `t3.machines` in the config an agent starts on the first of them that can take it, and on Remy's own machine ([ADR-0025](0025-agents-as-t3-code-threads.md)) when none can.

1. **A fixed order, and T3's own word on load.** `t3.machines` lists the machines, most preferred first. One is passed over when it isn't linked or doesn't answer, when T3 reports it short of memory, CPU or disk, when its link allows less than the agent's permission mode, or when it has no T3 project for the repo. The answer to `remy spawn` says why. Remy has no thresholds of its own.
2. **One login, at Remy's own T3 server.** The `t3` command sees only its own machine, so this goes through T3's MCP endpoint, whose tools take the machine and forward the call over T3's link. The endpoint takes OAuth only: `remy t3 login` has the user approve once in a browser and stores the token in `~/.remy/t3-login.json`, readable by the user alone. T3 ends such a sign-in after 30 days and gives no refresh token, so Remy says so in chat three days ahead. Without a valid login agents start on Remy's machine, and those on other machines show as `unreachable`.
3. **A step's verdict is the result of its turn.** `remy report` appends to a file on the machine it runs on, which on another machine is the wrong one. A step agent there is started with a schema for its result (verdict, summary, and the sentences for the reporter where the step asks for them); T3 has the agent submit it and checks it, and the daemon writes it to the reports file as `remy report` would. From there the factory can't tell the difference.
4. **A verdict that was late names no commit.** A report names the PR's head at the time it is made. When the machine was out of reach as the agent finished, the PR may have got commits since that nobody checked, so the report is written without a head, and the gate has the step run again.
5. **The daemon asks; nothing tells it.** Hooks on another machine write to that machine's files, so the daemon looks at each remote agent every 10 seconds and writes the events the hooks would have written. Questions, pickers, turn updates and the waiting list work from those.
6. **A start that may have gone through isn't repeated.** When the answer to a start is lost, Remy asks T3 for the thread by the request's id. If T3 can't tell either, `remy spawn` fails and says where to look, since two agents on one task is worse than none.
7. **Merging and deploying stay with Remy.** They are the daemon's own steps, on its own machine, whichever machine the agents run on.

## Considered Options

- **Read the verdict from the agent's last message.** Rejected. It needs a wording the agent keeps to and a parser for when it doesn't; T3 already checks a result against a schema and sends the agent back when it doesn't fit.
- **Have `remy report` on the other machine reach Remy,** over SSH or an open port. Rejected. Every machine would need a way into Remy's, and Remy set up on it.
- **Have the agent name the commit it checked.** Rejected. What goes to the merge would rest on a value an LLM wrote, and after the merge an agent's checkout isn't at the PR's head at all.
- **A token from `t3 auth session issue`, or T3's internal API.** Rejected. The MCP endpoint refuses such tokens, and the internal API is T3's own and changes with it.
- **T3's "Auto balance".** Not available: it is a feature of the app, not of its tools.
- **Spread agents by what is left of each machine's subscription.** Not now. T3's tools don't report it.
- **Log in to each machine.** Rejected. That is a browser sign-in per machine every 30 days, for calls T3 already forwards.

## Consequences

- `spawnPermissionMode` applies on linked machines, since these tools take a mode. Only agents on Remy's own machine need `fullAccess`.
- Some agents always start on Remy's machine: those without a worktree of their own, those whose prompt names files in `~/.remy` (a task from Slack has its thread and attachments there), and those in a repo without a GitHub `origin`, which is what identifies a repo across machines.
- The other machine needs Claude Code signed in, `gh`, the repo as a T3 project, and Remy's plugin where prompts name its skills. Remy doesn't check the last.
- Remy can't remove a worktree on another machine. T3's own cleanup there can, and is off by default.
- `remy trace` lists a remote agent but has no numbers for it: its transcript is on the other machine.
- A finished turn or a question from another machine reaches chat up to 10 seconds later.
- A user who misses the reminder gets every agent on Remy's machine until they sign in again.
