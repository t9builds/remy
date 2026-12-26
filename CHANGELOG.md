# Changelog

## 0.16.0

- Every session Remy starts runs on a model and effort it picks by step: `implement`, `review` and `fix` on Opus at high effort, the verify steps on Opus at medium, the conflict resolver and the coordinator on Sonnet at medium, and any other factory step on Opus at high. Change them with `models` in `~/.remy/config.json`, and per repo with `models` in `.remy/factory.ts`, which wins ([ADR-0019](docs/adr/0019-remy-picks-each-sessions-model.md)).
- `remy status --json`, `remy factory --json` and each `remy report` line in `~/.remy/reports.jsonl` show the model and effort an agent ran on.
- The factory picks up your own new PRs without `remy factory start` (`autoPickup`, [ADR-0018](docs/adr/0018-factory-auto-pickup.md)).
- A verify agent posts its evidence on the PR before it reports.
- A Slack mention is never lost to a cursor that moved past it.

Earlier releases are in the [git history](https://github.com/t9builds/remy/commits/main).
