---
status: accepted
---

# A verdict that lands after a timeout hold is taken

A step agent that has not reported holds its run: after the step's `timeoutMinutes` while it still works, or after a grace period once it stopped. Until now only `remy factory retry` moved such a run, and a retry starts the step over with a new agent. On finlay-api#972 the review agent was held at 11:17 for working too long, reported `fixed` at 11:21, and the factory ignored it. The run stayed held until a person retried it, and the new review redid about 90 minutes of work.

So a run held for exactly those two reasons now takes its agent's late verdict:

1. **Only the silent-agent holds.** The run's reason is the one `reportOf` gave (`<step> (<agent>) ... without reporting`), and the run still has that agent. Every other hold (a failed step, the fixer's limit, CI, a push that didn't change the PR, a no from the user) still waits for a person.
2. **Only a verdict on that step, since that agent started.** The same match as for a verdict in time: a `pass`, `fixed` or `fail` for the PR and the step, at or after the agent started. The session that reported is not compared, so a report someone else makes for that PR and step counts too.
3. **Only for a commit it covers.** `remy report` records the PR's head when the agent reports, which is not always the commit the agent read. A `pass` or `fail` therefore counts only when its `head` is absent or the commit the run checks. If someone pushed while the agent worked, its `pass` names the new head, and taking it would let the gate merge commits nobody reviewed. A `fixed` may also name the PR's head now, because the agent pushed. After the merge the head isn't compared: the agent checks what was deployed. Any other report leaves the run held, and so does one on a PR that was closed.
4. **As if it came in time.** The run goes back to the agent stage and the step reads the verdict through the usual path: the verdict post, the fixer or a hold on `fail`, awaiting-fix on `fixed`, and the agent is closed.

A retry newer than the hold still wins, and a hand merge is still followed.

## Considered Options

- **A longer timeout.** Rejected. It delays every hold on an agent that is truly stuck, and a late verdict can still miss it.
- **Accept any report head.** Rejected. A verdict on an older commit says nothing about the code the run would merge.
- **Accept any verdict on the PR's head now.** Rejected for `pass` and `fail`. The head is read when the agent reports, so it can be a commit the agent never saw.
- **Accept a verdict only before a new commit.** Rejected. A `fixed` always comes with a new commit.

## Consequences

- A held run can leave the waiting list without anyone acting.
- New commits that already restarted the held run win over its late verdict. The restart is not what awaiting-fix does. Awaiting-fix waits for CI and resumes the same step in its next round, with the run's reports and fix counts kept. A restart begins at the first step, round 1, with reports, approvals, fixes and resolutions cleared, and doesn't wait for CI.
- That restart is the usual outcome of a late `fixed` when a ready session of the author is on the PR: the agent pushes before it reports, and the factory looks for new commits before it reads reports. The old agent is then closed as an orphan, possibly before it reports. A late `fixed` is mainly taken when no ready session is on the PR, such as a run from `remy factory start`.
