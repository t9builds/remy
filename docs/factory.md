# Factory

The factory is a built-in extension that takes a change from "the agent says it's done" to verified on production. No person reviews the code by default. Agents that didn't write a change verify it at every point where it moves on, and you're asked only for judgment calls.

Each repo defines its pipeline in `.remy/factory.ts`, committed with the code:

```ts
import { action, agent, defineFactory, gate, wait } from "remy/factory";

export default defineFactory({
  autonomy: "deploy-prod", // the most the team allows
  environments: {
    dev: { detector: "cloudbuild", project: "acme-dev", url: "https://dev.acme.example" },
    prod: { detector: "command", check: "./scripts/deployed.sh prod {sha}", deploy: "./scripts/deploy.sh prod {sha}" },
  },
  steps: [
    agent("review", { skill: "/remy:review", repeat: "until-clean", maxRounds: 3 }),
    gate("merge", { maxLines: 400, protect: ["migrations/**"] }),
    action("merge"),
    wait("deploy", { env: "dev" }),
    agent("verify-dev", { skill: "/remy:verify", env: "dev" }),
    agent("release-check", { skill: "/remy:release-check", onHold: "ask-human" }),
    action("deploy", { env: "prod" }),
    wait("deploy", { env: "prod" }),
    agent("verify-prod", { skill: "/remy:verify", env: "prod", onFail: "notify-author" }),
    action("notify"),
  ],
});
```

| Step | Done by | What it does |
|---|---|---|
| `agent(name, { skill })` | a fresh agent running the skill | Works on the PR in its own worktree and finishes with `remy report <name> pass\|fail\|fixed --pr <url> --summary "…"`. After the merge, a step with `env` may add `--for-reporter "…"` to a pass, which Remy posts to [whoever reported the problem](usage.md#tasks-from-slack-threads). `fixed` with `repeat: "until-clean"` hands the step to another fresh agent once CI is green on the fixes. Up to `maxRounds` (default 3) rounds may fix; the last one's fixes get one more round that checks them, and a `fixed` there waits for you. `fail` goes to the fixer before the merge (`onFail: "fix"`, the default; after the merge it waits for you), waits for you (`"hold"`), asks you whether to go on (`"ask-human"`, or `onHold`), or tells you at once and offers a fix (`"notify-author"`; the offer lapses after 3 days unanswered) |
| `wait("ci")`, `wait("deploy", { env })` | Remy | CI green on the PR's head; the merge commit deployed, seen by Cloud Build (`detector: "cloudbuild"`) or a `check` command that exits 0 |
| `gate(name, { maxLines, protect })` | Remy | Changed lines, protected paths, CI, and that each verdict covers the PR's current head; new commits send the PR back to the step that hasn't seen them |
| `action("merge" \| "deploy" \| "notify")` | Remy | Merges with `gh pr merge --match-head-commit`, runs the environment's `deploy` command, tells you the change is through (not for a change from a [Slack thread](usage.md#tasks-from-slack-threads)) |

Any skill can be an agent step: Remy adds the PR, the rules and the `remy report` line to its prompt, and reads only that report, never the agent's text. Remy ships default skills, so a pipeline works before you bring your own:

| Skill | What it does |
|---|---|
| `/remy:review` | Bugs first. Three reviewers in parallel, each through one lens: flow (does it do what it should, also when it fails or runs twice), reach (does it fit what it meets outside the diff: the values an API really sends, callers, stored data) and upkeep (the repo's own rules, design, tests, docs, and the app run for real). The verifier checks each finding against the code, hands the bugs and the few other findings worth a change to a fixer agent, pushes, and records the review on the PR: a summary, and a thread on each finding's line, resolved with how it was fixed or decided. Smaller test, doc and design findings are listed, not fixed. It also answers open comments from other reviewers, such as Codex or Devin. With `repeat: "until-clean"`, a fresh round reviews every fix |
| `/remy:verify` | Runs the change: on an environment after a deploy, or from the PR's checkout before the merge (an agent step without `env`), and posts its evidence on the PR |
| `/remy:fix` | The fixer, not a step: reproduces red CI or a step's failure, fixes the root cause with a test, runs every check, pushes, and records the fix on the PR |
| `/remy:resolve` | The conflict resolver, not a step: brings a PR that conflicts with its base up to date, resolving each conflict by what both sides' commits and the PR meant, runs every check, pushes, and records how on the PR |
| `/remy:release-check` | Decides whether a verified change can go to production on its own |
| `/remy:implement` | Not a step: how an agent Remy starts builds its task, so the review finds little. Grounds itself in the repo's rules and code, follows a playbook for a feature, a bug fix (reproduce, failing test first, root cause) or a refactor (pin the behavior, subtract first), shapes the change before writing it, proves it on the real thing, reviews its own diff against the reviewers' lenses and opens a ready PR. The default `spawnTemplate` |
| `/remy:create-verification-skill` | Not a step: run it once in a repo to write the repo's own `verify-<app>` skill, which launches the app, drives it like a user and captures evidence. `/remy:review` and `/remy:verify` follow it when it's there |

Before the merge, a failure doesn't wait for you. Red CI (at `wait("ci")`, a gate, or after an agent's fixes) and a step's `fail` go to a fixer agent, which fixes the cause, pushes, and the pipeline runs again from its first step, so a fresh review checks the fix. You're asked only when the fixer says the fix needs your call, or the run has used `maxRounds` fixes and still fails. Set it with `fixer` next to `steps`: `fixer: { skill: "/our-fix", instructions: "…", maxRounds: 3, timeoutMinutes: 60 }` (all optional), or `fixer: false` to hold every failure for you. An agent step can't be called `fix`: that is the name the fixer reports as.

Remy keeps a PR mergeable while it's in the factory. When the PR conflicts with its base (GitHub says `mergeable: CONFLICTING` or `mergeStateStatus: DIRTY`), a resolver agent brings it up to date before anything else runs on it, and the pipeline runs again from its first step on the result. The base can be the trunk or another PR's branch. The resolver merges the base in by default, so nothing is force-pushed and a concurrent push is never lost. Set `conflicts: { strategy: "rebase" }` to rebase instead, pushed with `--force-with-lease` on the head it started from. The resolver starts only when no other factory agent still works on the PR. In a stack, the lowest PR that conflicts goes first, and the PRs above it are checked again on its new head. While GitHub is still working out whether a PR merges cleanly (`UNKNOWN`, just after a push to it or its base), the gate and the merge wait. When the resolver finds nothing to resolve but GitHub still says the PR conflicts, that head isn't sent to the resolver again while its base doesn't move; the gate and the merge still check, and hold it for you if GitHub keeps saying so. You're asked only when a conflict needs a product decision (the resolver's question is on the waiting list), or the run has used `maxRounds` resolutions (finding nothing to resolve doesn't count as one). Set it with `conflicts` next to `steps`: `conflicts: { strategy: "merge", skill: "/our-resolve", instructions: "…", maxRounds: 3, timeoutMinutes: 60 }` (all optional), or `conflicts: false` to have the gate hold a conflicting PR for you. An agent step can't be called `resolve`.

To run a step on another model or effort in this repo, whoever runs it, set `models` next to `steps`, by step name, `fix`, `resolve` or `default`: `models: { review: { effort: "max" }, "verify-dev": { model: "sonnet" } }`. It wins over each person's own `models` ([Models](configuration.md#models)).

Any factory agent whose push is rejected because the branch moved (its author pushed, or someone rebased it) fetches the new head, replays its own commits onto it, runs the checks again and pushes again. It never force-pushes, and it doesn't hand you a patch to apply.

The defaults judge a change by the repo's own written rules (`AGENTS.md` or `CLAUDE.md`, ADRs, lint and dependency rules), so most teams shape them by writing those down. To steer one step, add `instructions` (`agent("review", { skill: "/remy:review", instructions: "Migrations need a rollback." })`). To replace one, name your own skill or a skill pack's: `agent("review", { skill: "/our-review" })`.

How far Remy goes on its own is the lower of the repo's `autonomy` and yours in `~/.remy/config.json`. A teammate who clones a repo set to `deploy-prod` gets `notify` until they raise their own:

| Level | Remy does |
|---|---|
| `notify` | nothing in the factory; it only reports, as without one |
| `verify` | runs the agent, wait and gate steps; asks you before it merges |
| `merge` | merges verified changes |
| `deploy-dev` | deploys verified changes to dev |
| `deploy-prod` | promotes to production after dev verification |

A step above your level is asked for: reply `yes` in its thread and Remy does it, or merge the PR yourself and the run carries on after the merge. A held run, such as a gate that stops it, a failure the fixer couldn't fix, or an agent that stopped without reporting, is on the waiting list with its reason. Decide, then `remy factory retry <pr>` runs the step again. New commits restart a held run, unless they are the fixes its last agent reported. A step agent's verdict that lands after the run stopped waiting for it (it ran past the step's timeout, or stopped without reporting) is still taken and the run carries on from it, unless the PR was closed or merged without the factory, new commits already restarted the run, or it is a `pass` that names a commit other than the one the run was checking.

The factory runs only in repos listed in `extensions.repos`, and only on PRs of sessions on your machine, so two teammates' Remys never act on each other's changes. For a PR no session of yours is on, such as one pushed by hand, `remy factory start <pr>` (a URL, number or branch) starts its run. Start it again after new commits if it was held. Sessions sharing a [GitButler](https://gitbutler.com) workspace each get the PR of the branch they named, so one session's PR never runs as another's. Step agents, fixers and resolvers count against `maxFactoryAgents`, and new ones pause for half an hour when Claude Code reports a usage limit. `remy factory` (or `/factory` in the chat) shows where each PR stands. `remy factory check` validates a repo's `factory.ts` (including `fixer`, `conflicts` and `models`) and shows the autonomy that applies and how conflicts are resolved.

### Auto-pickup

To have the factory take every new PR of yours without `remy factory start`, give the workspace runs should report to an `autoPickup` block. `{}` uses the defaults:

```json
{ "name": "work", "repos": ["acme-corp/*"], "autoPickup": {} }
```

Every `pollIntervalMinutes`, the daemon lists each author's open PRs in the factory repos with `gh pr list`, and starts each one opened less than `maxAgeHours` ago, the same way `remy factory start` does. No message is posted and nothing is asked. A PR the factory knows already, running or finished, isn't started again, nor one auto-pickup started before, also after a restart. Older PRs are never started on their own, so turning it on doesn't sweep up your backlog.

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` turns it off and keeps the settings |
| `authors` | the login `gh` is signed in as | GitHub logins whose PRs are picked up |
| `repos` | every repo in `extensions.repos` with a `.remy/factory.ts` | GitHub repos to watch, as `owner/name`; each must be in `extensions.repos` |
| `maxAgeHours` | `24` | Only PRs opened less than this long ago; the window rolls with each poll |
| `skipDrafts` | `true` | A draft is picked up once it's marked ready, if still inside the window; `false` starts drafts too, and the gate holds them until ready |
| `pollIntervalMinutes` | `5` | Minutes between looks at GitHub |

A PR that a session of yours has is left to the session's own run, which starts when the PR is ready. A repo whose factory is missing, doesn't load or is at `notify` is skipped (logged once), and looked at again each poll. A failed `gh` is logged and tried at the next poll. While `~/.remy/autopickup-disabled` exists, auto-pickup doesn't poll. `remy factory` shows when it last looked and what it started, and `~/.remy/daemon.log` has each start and skip. See [ADR-0018](adr/0018-factory-auto-pickup.md).

Coming from an external watcher script that ran `remy factory start` on a timer: on its first run, auto-pickup takes the PR URLs listed in `~/.remy/autopickup-state.json` (`{"enrolled": [...]}`) as already started. Stop the watcher before you restart the daemon with `autoPickup` set, so the two don't both start the same PR.
