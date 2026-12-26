---
status: accepted
---

# A verdict that lands after a timeout hold is taken

A step agent that has not reported holds its run: after the step's `timeoutMinutes` while it still works, or after a grace period once it stopped. Until now only `remy factory retry` moved such a run, and a retry starts the step over with a new agent. On finlay-api#972 the review agent was held at 11:17 for working too long, reported `fixed` at 11:21, and the factory ignored it. The run stayed held until a person retried it, and the new review redid about 90 minutes of work.

So a run held for exactly those two reasons now takes its agent's late verdict:

1. **Only the silent-agent holds.** The run's reason is the one `reportOf` gave (`<step> (<agent>) ... without reporting`), and the run still has that agent. Every other hold (a failed step, the fixer's limit, CI, a push that didn't change the PR, a no from the user) still waits for a person.
2. **Only a verdict on that step, since that agent started.** The same match as for a verdict in time: a `pass`, `fixed` or `fail` for the PR and the step, at or after the agent started. The session that reported is not compared, so a report someone else makes for that PR and step counts too.
3. **A `pass` only for the commit the run checks.** `remy report` records the PR's head when the agent reports, which is not always the commit the agent read. If someone pushed while the agent worked, its `pass` names the new head, and taking it would let the gate merge commits nobody reviewed. So a `pass` counts only when its `head` is absent or the commit the run checks. A `fail` or `fixed` counts on any head: the agent may have pushed before it reported, and someone may have pushed after. Neither lets more through than one in time: a `fail` goes where the step's `onFail` says, a `fixed` on a step with `repeat: "until-clean"` leads to a check of the new head, and the gate merges only a head that every verdict it needs names. On a step without `until-clean`, a `fixed` vouches for the head it names, with no new check. If someone else pushed before the agent reported, their commit can merge unreviewed. This limit is accepted because a `fixed` in time does the same, and the agent's own push moves the head too: refusing a moved head would refuse nearly every real late `fixed` on such a step. Closing the gap belongs in a change that covers both. After the merge the head isn't compared: the agent checks what was deployed. Before the pipeline's merge, no verdict is taken on a PR that was closed or merged by hand; a failed lookup of the PR doesn't stop one.
4. **As if it came in time.** The run goes back to the agent stage and the step reads the verdict through the usual path: the verdict post, the fixer or a hold on `fail`, awaiting-fix on `fixed`, and the agent is closed.

A retry newer than the hold still wins, and a hand merge is still followed.

## Considered Options

- **A longer timeout.** Rejected. It delays every hold on an agent that is truly stuck, and a late verdict can still miss it.
- **Accept a `pass` on any head, or on the PR's head now.** Rejected. The head is read when the agent reports, so it can be a commit the agent never saw.
- **Compare the head for `fail` and `fixed` too.** Rejected. A review can push fixes and still report `fail`, and someone can push after a `fixed`. Refusing those loses a finding or a fix that would count in time, and protects little. A `fail` never vouches for a commit, and with `until-clean` a `fixed` gets a new check. Without `until-clean` it would stop a `fixed` from vouching for someone else's push, but also nearly every real late `fixed`, and the same gap would stay open in time (point 3).
- **Accept a verdict only before a new commit.** Rejected. A `fixed` always comes with a new commit.

## Consequences

- A held run can leave the waiting list without anyone acting.
- New commits that already restarted the held run win over its late verdict. The restart is not what awaiting-fix does. Awaiting-fix waits for CI and resumes the same step in its next round, with the run's reports and fix counts kept. A restart begins at the first step, round 1, with reports, approvals, fixes and resolutions cleared, and doesn't wait for CI.
- That restart is the usual outcome of a late `fixed` when a ready session of the author is on the PR: the agent pushes before it reports, and the factory looks for new commits before it reads reports. The old agent is then closed as an orphan, possibly before it reports. A late `fixed` is mainly taken when no ready session is on the PR, such as a run from `remy factory start`.
