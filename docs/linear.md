# Linear

Give a workspace `linear` settings (`remy setup` asks, along with a [personal API key](https://linear.app/settings/account/security)) and every PR a session of yours opens there gets a Linear issue:

1. Remy uses the issue that already has the PR attached, for example by Linear's GitHub integration. If there is none, it uses an issue the branch, title or body names (`ENG-123`, as in Linear's branch names `tom/eng-123-fix-login`). If neither exists, it creates an issue in `linear.team`, titled after the PR, described by the agent's task, and assigned to you.
2. Remy attaches the PR to the issue, assigns the issue to you if nobody has it, and posts its link in the session's thread.
3. The issue moves forward as the PR goes:

| Phase | When | Default state |
|---|---|---|
| `working` | The PR is a draft | In Progress |
| `review` | The PR is ready, or in the [factory](factory.md) | In Review |
| `merged` | Merged, with factory steps still to go (a deploy, a check on production) | none: it stays in review |
| `done` | Merged, and the factory's run, if any, is through | Done |
| `closed` | Closed without a merge | Canceled, for an issue Remy created; one it found stays where it is |

```json
{ "name": "work", "repos": ["acme-corp/*"], "linear": { "team": "ENG", "states": { "merged": "Deploying" } } }
```

`linear.states` names your team's states per phase; `""` leaves the issue where it is in that phase. Remy never moves an issue back, nor one someone completed or canceled. A found issue may be shared by several PRs, or continued by another, so a PR closed unmerged cancels only an issue Remy created. Factory agents' PRs and PRs started with `remy factory start` don't get an issue. See [ADR-0017](adr/0017-prs-tracked-in-linear.md).
