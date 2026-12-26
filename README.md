<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/remy-dark.svg">
    <img src="assets/remy-light.svg" alt="Four Claude Code sessions (one working, one with a PR ready, one asking a question, one with failing CI) report to Remy, which keeps one list in your chat of what waits on you" width="100%">
  </picture>
</p>

# Remy

**All your Claude Code sessions, in one chat.** Remy watches every Claude Code session on your machine and messages
you in Slack or Telegram when one needs you. Reply there and the answer goes to that agent.

- **Know when it's done.** A message when an agent finishes, with its PR and CI status.
- **Answer from your phone.** Questions and multiple-choice pickers come to the chat. Your reply goes to the agent.
- **One list instead of a stream of pings.** A pinned message lists what waits on you, most urgent first.
- **Start work from the chat.** "start an agent in api: fix the flaky auth test", or react 🐭 to a bug report in Slack.
- **Optionally, ship it.** The [factory](docs/factory.md) reviews, merges, deploys and verifies your PRs.

It runs on your laptop with your own Claude Code login. There's no server to host.

## What it looks like

```
you:  start an agent in api: the invoice export times out for big accounts
remy: Started saffron in api. I'll report here.

remy: ❓ saffron asks: How should the CSV export run?
         1. Stream it — accounts are small
         2. Background job — email a link
you:  1
remy: ✅ Stream it

remy: saffron · api · done · PR #212 · CI ✓
```

And one pinned message, edited in place as things change:

```
Waiting on you (3)
🔴 pesto · asks: "one page or two?" → reply to its thread
🟠 risotto · CI failing: unit-tests → reply "fix CI"
🟢 brioche · PR ready for you → review it
```

## Quick start

You need macOS or Linux, Claude Code 2.1.224+, [Bun](https://bun.sh), `gh` logged in, and a Slack app or a Telegram
bot. On Claude Team or Enterprise, an admin first turns on **Channels** (Organization settings → Claude Code →
Channels).

```sh
claude plugin marketplace add t9builds/remy
claude plugin install remy@remy
```

Restart your Claude Code sessions so they load Remy's hooks, then:

```sh
~/.claude/plugins/cache/remy/remy/*/bin/remy setup   # once: repos, tokens, a test message; puts `remy` on your PATH
remy start                                           # keep this terminal open
```

Accept the development-channel warning: custom channels are a Claude Code research preview. Slack app scopes,
Telegram bots and running Remy as a service: [docs/setup.md](docs/setup.md).

## Talk to it

| You | Remy |
|---|---|
| "what's running?" | Lists your sessions, their PRs and CI |
| "start an agent in api: …" | Starts one in its own worktree and reports in its thread |
| Reply in an agent's thread | Sends it to that agent |
| "resume pear" | Carries on an agent that got stuck or stopped |
| "stop docs-cli" | Stops it |
| 🐭 on a Slack message | An agent takes the whole thread and posts its PR back there |

Remy doesn't write code itself. It won't stop, merge or close anything unless you ask, with one exception: once an
agent it started has its PR merged, Remy closes that agent. The factory merges and deploys only up to the autonomy
level you set.

## Docs

| | |
|---|---|
| [Setup](docs/setup.md) | Workspaces, Slack and Telegram, the daemon as a service |
| [Using Remy](docs/usage.md) | Pickers, the waiting list, Slack thread tasks, CLI commands, tracing, limits |
| [Configuration](docs/configuration.md) | `~/.remy/config.json` and the models each step runs on |
| [Factory](docs/factory.md) | Pipelines that take a PR to production, and auto-pickup |
| [Linear](docs/linear.md) | A Linear issue per PR, moved along as the PR goes |
| [Agents in T3 Code](docs/t3.md) | Optional: run agents as T3 Code threads you can open and steer |
| [Extensions](docs/extensions.md) | Your own behaviors in TypeScript |
| [How it works](docs/architecture.md) | Hooks, the daemon, the coordinator and the messengers |

## Develop

```sh
bun install
bun run check   # types, lint, module boundaries, unused and copy-pasted code, tests, dist/ up to date
bun run build   # bundles src/ into dist/, which is committed
bun src/cli.ts status   # run the CLI from source
```

Where code goes: [AGENTS.md](AGENTS.md). Remy runs its own factory on its PRs ([.remy/factory.ts](.remy/factory.ts)): add
this repo to `extensions.repos` and raise your `autonomy` to `merge` to use it.

## Credits

The review lenses, the reviewer prompt and the judgment of findings, the playbooks and principles of
`/remy:implement`, and `/remy:create-verification-skill` are adapted from
[pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT). Its license is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
