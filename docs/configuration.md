# Configuration

Remy reads `~/.remy/config.json`, which `remy setup` writes. If it has a syntax error, `remy start`, `remy setup` and the other commands that need it stop and say so, and leave the file as it is:

| Key | Default | Meaning |
|---|---|---|
| `workspaces` | | Slack workspaces and Telegram chats, see below |
| `repoRoots` | `["~/Repositories"]` | Where `remy spawn --repo <name>` looks |
| `spawnTemplate` | `/remy:implement {task}` | Prompt for spawned agents, e.g. `/start-feature {task}` |
| `spawnPermissionMode` | `auto` | Permission mode for spawned agents |
| `spawnWorktree` | `true` | Give each spawned agent its own worktree |
| `t3` | | Start agents as [T3 Code threads](t3.md) instead of `claude --bg`: `{ "fullAccess": true }`. `machines` lists linked machines to start them on first |
| `digestMinutes` | `15` | Minutes between notices of merged PRs and ended sessions |
| `coordinatorName` | `remy` | Session name of the coordinator |
| `coordinatorCompactPct` | `50` | Context-window percentage (1–100) at which the coordinator compacts; `0` keeps Claude Code's default, and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` set in your shell wins |
| `triggerEmoji` | `mouse` | Reacting with this emoji (Slack name) starts a task, like a mention |
| `tickSeconds` | `60` | Seconds between looks at the sessions and their PRs, which raise extension events |
| `extensions.repos` | `[]` | Repos whose `.remy/extensions` run in your daemon: paths, or names under `repoRoots` |
| `extensions.packages` | `[]` | Extension packages installed in `~/.remy` |
| `extensions.disabled` | `[]` | Extensions not to load, by name, built-in ones included |
| `autonomy` | `notify` | The most you let the [factory](factory.md) do with your changes: `notify`, `verify`, `merge`, `deploy-dev` or `deploy-prod` |
| `maxFactoryAgents` | `5` | Factory agents (verifiers, checks, fixers) running at once on your subscription |
| `models` | see [Models](#models) | Model and effort of each kind of session Remy starts |

Each workspace:

| Key | Meaning |
|---|---|
| `name` | Short label, e.g. `work`; names its tokens and state files |
| `repos` | GitHub repos whose sessions report here, e.g. `["acme-corp/*"]`; checked first |
| `paths` | Folders whose sessions report here |
| `slack.userId` | Your Slack member ID there; only this user can talk to your remy |
| `slack.transport` | `poll` or `socket` |
| `slack.channelRepos` | Default repo per channel for thread tasks, e.g. `{ "bugs": "api" }` |
| `slack.trustedApps` | Slack app IDs whose posts as you count as yours; Remy ignores other apps' posts in your name. `verify-remy` drives Slack this way |
| `telegram.userId` | Your Telegram user ID, set by pairing in `remy setup`; only this user can talk to your remy |
| `both` | With Slack and Telegram: `mirror` (default), `pings` or `follow` |
| `main` | The app that gets everything with `pings`, and the one `follow` starts with: `slack` (default) or `telegram` |
| `linear.team` | Track this workspace's PRs in [Linear](linear.md): the key of the team new issues go to, e.g. `ENG` |
| `linear.states` | The Linear state for each phase of a PR, by name; see [Linear](linear.md) |
| `autoPickup` | Start the factory on your own new PRs without asking; see [Auto-pickup](factory.md#auto-pickup) |

Leave out both `repos` and `paths` for the catch-all workspace. Configs from before 0.6, with flat `slackUserId` / `messenger` fields, are read as before.

```json
{
  "workspaces": [
    {
      "name": "work",
      "repos": ["acme-corp/*"],
      "slack": { "userId": "U012ABC", "transport": "poll" },
      "telegram": { "userId": 123456789 },
      "both": "pings",
      "main": "slack"
    },
    { "name": "personal", "telegram": { "userId": 123456789 } }
  ]
}
```

Each workspace with Telegram needs a bot of its own (`remy doctor` flags two sharing one), so the example above uses two bots.

A path covers the folder and everything inside it, not sibling folders that share its prefix, so prefer `repos` when worktrees sit next to the main checkout. Tokens can also come from `REMY_SLACK_BOT_TOKEN_<WORKSPACE>`, `REMY_SLACK_APP_TOKEN_<WORKSPACE>`, `REMY_TELEGRAM_BOT_TOKEN_<WORKSPACE>` and `REMY_LINEAR_TOKEN_<WORKSPACE>`.

## Models

Every Claude Code session Remy starts gets `--model` and `--effort`, chosen by the step it is for, so none runs on whatever your Claude Code defaults to:

| Step | Session | Model | Effort |
|---|---|---|---|
| `implement` | An agent you, the coordinator or a Slack task start (`remy spawn`), and a fix you accept from the factory | `opus` | `high` |
| `review` | The factory's review step | `opus` | `high` |
| `fix` | The factory's fixer | `opus` | `high` |
| `verify`, `verify-local`, `verify-dev` | The factory's verify steps | `opus` | `medium` |
| `resolve` | The factory's conflict resolver (merge or rebase) | `sonnet` | `medium` |
| `coordinator` | The coordinator `remy start` runs; `remy start --model …` or `--effort …` wins | `sonnet` | `medium` |
| `default` | Any other factory step, by its name in `factory.ts` (e.g. `release-check`) | `opus` | `high` |

Change them with `models` in `~/.remy/config.json`, and per repo with `models` in its [`.remy/factory.ts`](factory.md). Each setting names a step, or `default` for the steps it doesn't name, and takes a `model` (an alias such as `opus` or `sonnet`, or a full model name) and an `effort` (`low`, `medium`, `high`, `xhigh` or `max`), either or both:

```json
{
  "models": {
    "verify-dev": { "model": "sonnet" },
    "coordinator": { "model": "opus", "effort": "low" }
  }
}
```

The repo's `factory.ts` wins over yours, which wins over the table above, a field at a time: a repo that sets only `effort` for `review` keeps your model for it. In each, a step's own setting comes before its `default`. A mistake (an effort that isn't one of the five, an unknown setting) fails the session's start with the setting named, rather than falling back; a factory.ts's is reported as for the rest of it. `remy status --json` shows each agent's `model` and `effort`, `remy factory --json` the run's current agent's, and every `remy report` line in `~/.remy/reports.jsonl` the reporting agent's. A session resumed with `remy resume` keeps what it was started with.
