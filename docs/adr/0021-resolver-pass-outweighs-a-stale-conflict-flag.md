---
status: accepted
---

# A resolver's pass outweighs GitHub's conflict flag on the same head and base

The factory sends a PR to the resolver whenever GitHub says it conflicts ([ADR-0015](0015-factory-keeps-prs-mergeable.md)). GitHub can keep saying so when it is wrong. ai-services#471 was stacked (natively) on #470 and GitHub said `CONFLICTING` / `DIRTY` while the branch already held the base's tip (3 ahead, 0 behind). The resolver reported `pass` ("nothing to resolve"); the run went back to its step, the next look before the agent started saw the same flag, and another resolver started. Each counted a resolution, and after three the run held. #471 never got its first review.

So the run remembers what a `pass` covered:

1. **On `pass`, the run records the PR's head and its base's tip** (`headRefOid` and `baseRefOid`), from a fresh look, when the head is still the one the resolver worked on.
2. **The same head on the same base tip isn't sent to the resolver again.** Everywhere the run looks for conflicts, a conflict on exactly those commits is taken as stale.
3. **Anything new still goes to the resolver.** A new head (a fix, a push) or a moved base (the PR below it in a stack changed) can conflict for real, so it is resolved as before.
4. **The gate and the merge still read GitHub's flag.** If GitHub still says the PR conflicts when it is about to go through, the gate holds it for a person, as with `conflicts: false`. Nothing merges on Remy's word against GitHub's.

## Considered Options

- **Check mergeability with git in the daemon** (`git merge-tree` of the head and the base). Rejected for now. The daemon would fetch into the repo's main checkout on every look, and it would still disagree with GitHub, which decides whether the merge goes through. The resolver already did that check with git, so its `pass` is the evidence.
- **Remember only the head.** Rejected. In a stack the base moves under a PR that doesn't change, and then the conflict can be real.
- **Stop counting resolutions that pass.** Rejected. The run would then loop on the stale flag without end instead of holding.

## Consequences

- A PR GitHub keeps flagging reaches its review and holds at the gate, where a person sees the flag and the reviewed change, instead of holding after three empty resolutions.
- The record is overwritten by the next `pass`, and a retry keeps it: retrying a hold on the same stale flag skips the resolver again.
