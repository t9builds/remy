---
status: accepted
---

# An until-clean step checks its last round's fixes before it holds

A step with `repeat: "until-clean"` sends a `fixed` to a fresh agent, so fixes are checked by an agent that didn't make them ([ADR-0008](0008-verifier-runs-parallel-reviewers-and-a-fixer.md)). `maxRounds` bounded that, but it counted the check as a round: when the last allowed round reported `fixed`, the run held at once with "still fixing after N rounds". Those fixes were exactly the ones nobody had checked. On ai-services#464 and finlay-api#1013 (review, `maxRounds: 3`) round 3 fixed, the run held, and a person got a PR whose last changes no review had seen.

So `maxRounds` now bounds the rounds that may push fixes, and one more round checks the last of them:

1. **The final check.** When round `maxRounds` reports `fixed`, the run waits for the new head and green CI as after any `fixed`, then a fresh agent takes the step once more (round `maxRounds + 1`).
2. **Its verdict.** `pass` goes on to the next step. `fixed` holds for a person ("still fixing after N rounds and a final check"): the check can never turn into more fixing rounds. `fail` goes the way of any failure (`onFail`). A held run doesn't restart on the fixes its last agent reported, or the factory's own push would start the rounds over.
3. **Its prompt.** The agent is told it is the final check of the earlier rounds' fixes, and that if it still fixes something, it reports `fixed` and a person decides. It may still fix, so a person gets the fix and not only a finding.
4. **A retry** starts the step over at round 1, as before.

## Considered Options

- **Raise `maxRounds`.** Rejected. Any cap has the same last unchecked round.
- **Hold with the last round's fixes reverted, or forbid fixes in the last round.** Rejected. A person would then redo a fix an agent already made; a fix with a held run is the better hand-off.
- **A check round that may not push.** Rejected. A real finding in the check would leave only a finding; letting it fix and then hold gives the person the fix and the decision.

## Consequences

- A step that keeps fixing costs one more agent before it holds.
- This changes what `maxRounds` means in a repo's `.remy/factory.ts` (a breaking change of `sdk/`): an until-clean step may take one more agent than `maxRounds`.
- A held run's reason says the final check also fixed, so the person knows the last fixes were checked once and still changed.
