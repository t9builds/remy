---
status: accepted
---

# A verdict that lands after a timeout hold is taken

A step agent that has not reported holds its run: after the step's `timeoutMinutes` while it still works, or after a grace period once it stopped. Until now only `remy factory retry` moved such a run, and a retry starts the step over with a new agent. On finlay-api#972 the review agent was held at 11:17 for working too long, reported `fixed` at 11:21, and the factory ignored it. The run stayed held until a person retried it, and the new review redid about 90 minutes of work.

So a run held for exactly those two reasons now takes its agent's late verdict:

1. **Only the silent-agent holds.** The run's reason is the one `reportOf` gave (`<step> (<agent>) ... without reporting`), and the run still has that agent. Every other hold (a failed step, the fixer's limit, CI, a push that didn't change the PR, a no from the user) still waits for a person.
2. **Only that agent's verdict on that step.** The same rule as a verdict in time: a `pass`, `fixed` or `fail` for the PR and the step, at or after the agent started.
3. **Not for a stale commit.** The report's `head` is absent, the commit the run checks, or the PR's head now. `remy report` records the PR's head when the agent reports, so a `fixed` names the commit it pushed, which is the PR's head. A report on any other commit leaves the run held.
4. **As if it came in time.** The run goes back to the agent stage and the step reads the verdict through the usual path: the verdict post, the fixer or a hold on `fail`, awaiting-fix on `fixed`, and the agent is closed.

A retry newer than the hold still wins, and a hand merge is still followed.

## Considered Options

- **A longer timeout.** Rejected. It delays every hold on an agent that is truly stuck, and a late verdict can still miss it.
- **Accept any report head.** Rejected. A verdict on an older commit says nothing about the code the run would merge.
- **Accept a verdict only before a new commit.** Rejected. A `fixed` always comes with a new commit.

## Consequences

- A held run can leave the waiting list without anyone acting.
- If the late `fixed` is read after the new commit restarted the held run, the restart wins. That run checks the new head from the first step, which is what awaiting-fix would lead to.
