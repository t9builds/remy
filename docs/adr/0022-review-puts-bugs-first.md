---
status: accepted
---

# The review puts bugs first: two of three reviewers hunt them, and small findings don't start a round

An evaluation of `/remy:review` over 578 records on 247 PRs (October 26 to December 26, 2026) showed it finds real bugs, and spends most of its work elsewhere:

- Of 892 findings it acted on, a third were bugs or security holes. A third were missing tests, and most of the rest docs and agent instructions.
- Of 348 rounds that pushed fixes, 174 fixed no bug, and 110 of those touched only tests or docs. Each one sent the PR through another round.
- Of 30 fixed bugs checked by hand, 26 were real, but 9 needed a situation nobody would meet, and rare edge cases were labeled `critical`.
- Bugs that got through sat outside the diff. A screen compared a field with `must_have` while the API in the other repo sends `mandatory`; its fixtures and types agreed with the screen.

Codex, whose comments the evaluation found the most useful, holds a finding to a stricter bar: introduced by the change, a named trigger, the affected code identified, and something the author would fix if told.

So the skill changes four things in [ADR-0008](0008-verifier-runs-parallel-reviewers-and-a-fixer.md)'s design, and keeps the rest:

1. **Lenses.** Two reviewers hunt bugs from opposite sides. **Flow** follows the behavior from start to end, also when it fails, repeats or races. **Reach** starts from the edges of the diff: the exact values the other side sends, read from the code that produces them, also in another repo; callers; paths not updated; things started and never ended. **Upkeep** takes design, tests, docs and running the app. Each lens starts with its own list to work through, because reviewers who read the same diff the same way find the same bugs.
2. **The bar for a bug** is Codex's, and severity is harm times likelihood. A rare edge case is never `critical`. A reviewer who can't settle one fact reports the bug as `unproven` and names the fact, so a stricter bar doesn't silence a suspicion; the verifier gets the fact.
3. **What gets fixed.** Every confirmed bug. Beyond that a failing check, a broken written rule, a doc the change makes false, and a missing test only for a bug fix or for behavior that moves money, grants access, changes data or messages people. Other real findings go in a new bucket, **noted**: the record lists them, nobody fixes them, and they don't keep a PR from `pass`. A bug is only noted when nobody will realistically hit it, its harm is cosmetic, or the change leaves it as it was; needing an unusual moment isn't enough.
4. **Other reviewers' comments.** The verifier judges every open comment from Codex, Devin or a colleague like a reviewer's finding and answers it: fixed, or why not. Before, it left them alone, and 8 of 16 disagreements between Remy and a paid tool were never mentioned on the PR.

## What the comparison showed

Old and new skill reviewed the same frozen past PRs, one run each, and a separate agent judged every finding without knowing which skill it came from. "Acted on" is fixed, decided or sent to a person; "serious" is medium or high harm that someone could realistically hit.

| | First draft, 10 PRs: old → new | This version, 3 other PRs: old → new |
|---|---|---|
| Serious bug findings acted on | 52 → 49 | 22 → 22 |
| Findings acted on that weren't bugs | 28 → 17 | 17 → 8 |
| `critical` labels, and how many were right | 33 (10) → 11 (8) | 9 (2) → 3 (2) |
| Serious bug findings left unfixed | 0 → 2 | 0 → 1 |

So this version finds about as many bugs as before, not more, and spends less on the rest. The separate lists and the stricter rule for **noted** came after the first draft. The lists didn't visibly reduce how often all three reviewers raise the same bug.

The limits: a single run is noisy, three PRs are few (three more were planned and hit a usage limit), and four of the first ten had shaped the design. Both skills were told where the other repos were, so the gain from **reach** looking there isn't measured. Fixing, answering comments and running the app weren't exercised.

## Considered Options

- **Four reviewers: two for bugs, plus design and proof as before.** Rejected. Every round would cost a third more, for the part of the review that mattered least.
- **Several identical bug passes and a majority vote, as Cursor's Bugbot first did.** Rejected. A vote drops the bug only one pass sees, and the verifier already checks each finding against the code.
- **Drop test and doc findings.** Rejected. Some are worth fixing, and a list on the PR costs a reader nothing.
- **Let the fixer do the noted ones when it is running anyway.** Rejected. Each extra edit is new code for the next round to review.
- **Keep fixing every missing test.** Rejected. Fix commits held three times as many test lines as source lines, and `/remy:implement` already asks the author for tests.

## Consequences

- `/remy:implement` shares the lenses, so agents build to the same bar.
- A PR can merge with noted test, doc and design gaps. They stay on its record; a team that wants one always fixed writes it down as a rule in its repo.
- **Reach** needs the other repo's code: a checkout next to the PR's, or `gh`. Without either it can only report the value as `unproven`.
- The record's table has a **Kind** column, so the share of bugs can be counted later.
