---
status: accepted
---

# Remy picks the model and effort of every session it starts

Remy started its agents, factory step agents and the coordinator with no `--model` or `--effort`, so each ran on whatever the machine's Claude Code defaulted to. A fixer could run on Sonnet one day and Opus the next, depending on the last `/model` someone chose, and nothing recorded which. Mechanical work (merging a base in, relaying messages) cost as much as a review, and judgment work could quietly run on less.

Remy now passes both flags to every session it starts, chosen by the step the session is for (`shared/models.ts`):

1. **One table of defaults, by step.** Judgment (`implement`, `review`, `fix`, and any step a repo names itself) is Opus at high effort. Checks (`verify`, `verify-local`, `verify-dev`) are Opus at medium: they mostly run the change and read what it does. Chores (`resolve`, `coordinator`) are Sonnet at medium.
2. **Overrides by layer, a field at a time.** A repo's `factory.ts` `models` wins over yours in `~/.remy/config.json`, which wins over the table. Each layer is looked up by the step and then its `default`, and a field it leaves out falls through. A repo can raise one step for everyone who runs its factory, and you can change your own machine's sessions without touching a repo.
3. **Strict.** A `models` entry with an unknown effort, a flag-like model or an unknown setting fails: the session doesn't start, or the `factory.ts` isn't used, with the setting named. A silent fallback would bring back the problem this solves. A model name is checked for its form only: which models an account can use is Claude Code's to say.
4. **Recorded.** Each agent's spawn record keeps the model and effort it got. `remy status --json`, the factory run's agent and every `remy report` line carry them, so a verdict shows what reached it.

## Considered Options

- **Inherit Claude Code's default (as before).** Rejected: the user's `/model` choice and Claude Code's own default change under Remy, and the model behind a verdict can't be known afterwards.
- **One model for every session, set in config.** Rejected: a conflict merge and a review don't need the same model, and one setting makes you choose between paying Opus for chores or running reviews on less.
- **Set the model in each skill's frontmatter.** Rejected: a repo replaces skills with its own (`agent("review", { skill: "/our-review" })`), and the coordinator isn't a skill.

## Consequences

- The coordinator moves to Sonnet at medium effort by default. Relaying and starting agents is the coordinator's work; the agents do the judgment. Set `models.coordinator` or pass `remy start --model …` to change it.
- `remy resume` doesn't pass the flags: Claude Code starts a copy of the session when `--resume` gets any option, and the resumed session keeps the model it was started with anyway.
- Nothing in Remy starts a session for Dependabot PRs or triage. A repo's step for those is a factory step and gets the `default`, or what the repo's `models` sets for it.
