# Review lenses

One reviewer per lens. **Flow** and **reach** hunt bugs, each from its own side; **upkeep** covers everything else. Three reviewers who read the same diff the same way find the same bugs, so each lens starts with a list to work through that the others don't make. Each lens is a set of questions; a reviewer applies the ones the change makes relevant and skips the rest. A one-line bug fix needs no essay on architecture.

## Flow

Does the change do what the intent says, every time it runs? Start where the behavior starts (the request, the click, the job, the command) and follow it to its end.

**Your list:** every step the changed behavior takes, from trigger to last effect, across files. At each step ask what happens when it fails, when it runs a second time, and when something else changed the same state since the step before. The bugs only you find sit between two steps that are each correct alone.

- **The claim.** Walk the intent's main path through the code with a real example, value by value. Does it actually happen? Is anything the intent promises missing?
- **Failure.** Each call that can fail: is the error handled, passed on, or silently swallowed? What is left half-done, and what does the user see?
- **Again, late, at once.** The same thing runs twice, is retried after the world moved on, crashed halfway last time, or runs beside another writer of the same state. In a UI: a reload, Back, a second tab, a slow response.
- **Edges that occur.** Empty, missing, duplicate, out-of-order or very large input, time zones, encodings: the ones this system really produces.
- **Security.** Untrusted input reaching a shell, SQL, a path, a template or `eval`. Missing auth or permission checks, another tenant's id. Secrets in code, logs or errors. Trace the input to the sink and show it.

## Reach

Does the change fit what it meets outside the diff? Start from the edges of the diff: every value that comes in, goes out or is left behind.

**Your list:** every value, call, event, stored field and started thing that crosses the edge of the diff, with the code on the other side open. Go through the callers and the code that does a similar job but isn't in the diff. The bugs only you find are in files the diff doesn't show.

- **What the other side really sends.** For each status, enum, field or format the change reads from an API, a queue, a database or a third party, open the code that produces it and compare the exact values. When it lives in another repo, look there: a checkout next to this one, or `gh`. This repo's types, mocks and fixtures only say what someone believed.
- **Who relies on what changed.** Callers, other readers of a stored file or column, a wire format, a config key, a feature flag, an older version still running during a deploy. Grep shows the callers; look where grep stops.
- **The paths not updated.** Where else is the same rule, status or case handled: a second switch, another entry point, a job that does the same work? Does each one still hold?
- **What it starts, it ends.** Anything the change opens, schedules, locks or spawns: is it closed on every way out, cancel and failure included?
- **Limits it doesn't own.** Sizes, rates, timeouts and required fields of the services it calls.

## Upkeep

Is the change built the way this repo builds, and can the next person trust its tests and docs?

**Your list:** the repo's written rules that apply here, and each claim in the intent with the test that would fail if it were false. Two others trace the code for bugs, so don't. Report a bug when a rule, a test or a run shows you one.

### Design

Does the change fit the system it lands in, and is it as simple as it can be?

- **The repo's rules first.** Module ownership, dependency direction, naming and glossary terms, the decisions in the ADRs, file and test conventions. A change that breaks a written rule is a finding even when the code works.
- **Root cause or symptom.** A guard that hides a broken invariant, a retry that hides a broken contract, a cast that silences a modeling error, a fix in module A that belongs in module B's contract. If the fix is a convention someone must remember, could a type, a lint rule or a check make the wrong thing impossible?
- **Bolted on or integrated.** Had this requirement been known from the start, would the code look like this? Ad-hoc conditionals and special cases scattered through an unrelated flow are a design problem, not a style nit.
- **Red flags.**
  - *Shallow module*: a big interface hiding little; callers coordinate several calls for one operation.
  - *Information leakage*: one internal decision (a format, a policy) known by several modules.
  - *Pass-through*: a layer that forwards the same arguments and adds nothing.
  - *Split ownership*: two modules write the same state or keep their own copies.
  - *Two ways to do one task*: a new path added beside an old one that stays alive.
  - *Hand-synced lists*: the same items listed in several places that must be edited together.
  - *Temporal decomposition*: modules split by execution order (load, validate, save) instead of the knowledge they own, each repeating the same rules.
  - *Importable internals*: a module's internals reachable from outside it, so callers import them and they become its interface.
- **Complexity budget.** Abstractions with one caller, options for cases that don't exist, dead code, compatibility paths nobody needs. Look for the restructuring that makes whole branches or layers disappear, not only local cleanup. Simpler wins unless simpler is wrong; duplication beats the wrong abstraction.

### Tests and docs

- **Tests where a bug would hurt.** A bug fix has a test that fails without it. So does new behavior that moves money, grants access, changes or deletes data, or sends people a message. Tests assert behavior a user or caller sees, not implementation details that break on a refactor.
- **Run it for real.** If the repo has a verification skill (`.claude/skills/verify-*/SKILL.md` or similar), follow it for the features the change touches: launch, drive, capture evidence, clean up. Otherwise run the change the way a user would: the command, the endpoint, the screen. Report what you ran and what you saw. Wrong behavior you see is a `bug`.
- **The real thing, not a proxy.** Checks that read cached or derived state instead of the value itself; code that trusts a self-report or a summary instead of the output it describes.
- **Docs that are now wrong.** A doc, comment, glossary entry, ADR or verification-skill entry this change makes false. Also one the repo's rules say a change like this adds.
- **The checks.** A check that fails, a test that is skipped, flaky or newly disabled, a lint rule switched off to make it pass.
