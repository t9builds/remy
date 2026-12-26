# Remy

A relay between the messengers a team uses and the Claude Code sessions on each person's machine, with a factory that takes changes to production.

## Relay

**Daemon**:
The long-running Remy process that owns the messengers, session events, the waiting list and extensions.
_Avoid_: server, channel, backend

**Coordinator**:
The Claude Code session that talks to the user through the daemon and briefs agents.
_Avoid_: remy session, bot

**Workspace**:
One place Remy talks to you about a set of repos: a Slack workspace, a Telegram chat, or both.
_Avoid_: team, account

**GitButler workspace**:
GitButler's checkout, on `gitbutler/workspace`, with several branches applied at once, often one per agent. Not a Remy **Workspace**. Remy tells whose branch is whose from each session's own commands ([ADR-0010](docs/adr/0010-gitbutler-session-branch-from-its-commands.md)).
_Avoid_: workspace, on its own

**Session**:
Any Claude Code session on the user's machine, whoever started it.

**Agent**:
A session Remy started for a task: in the background, or as a **Thread** in T3 Code.
_Avoid_: worker, bot

**Thread**:
An agent's conversation in T3 Code, when `t3` in the config has Remy start agents there. Its id is the agent's; the Claude Code process inside it comes and goes ([ADR-0025](docs/adr/0025-agents-as-t3-code-threads.md)). Slack's threads are always "Slack thread" or "the agent's thread" in chat.
_Avoid_: T3 session, chat

**Machine**:
A computer linked to Remy's own in T3 Code and listed in `t3.machines`, where agents start before they start on Remy's ([ADR-0026](docs/adr/0026-agents-on-linked-machines.md)).
_Avoid_: environment (T3's word; Remy's environments are where a PR is deployed), host, node

**Models**:
The model and effort each session Remy starts runs on (`claude --model`, `--effort`), chosen by the step it is for: a pipeline step's name, `fix`, `resolve`, or `implement` and `coordinator` for the two kinds Remy starts outside a pipeline. A repo's `factory.ts` wins over your config, which wins over Remy's defaults ([ADR-0019](docs/adr/0019-remy-picks-each-sessions-model.md)).
_Avoid_: tier, profile

**Resume**:
Continue an agent's own session in the background after it got stuck or its process ended, with its history, branch, worktree and uncommitted edits, under the same id and name. `remy resume` does it for one agent; `remy start` for every unfinished one, except those in T3 Code.
_Avoid_: restart, respawn (Claude Code's `respawn` restarts a process on a new version), retry (the factory's, which starts a new agent)

**Trace**:
What Remy's agents did for a PR, or one agent did, read from Claude Code's transcripts: tools, skills, subagents, tokens, cost and verdicts. `remy trace` shows it.
_Avoid_: log, history

**Slack task**:
Work the user started from a Slack channel thread, by mentioning the bot or with the trigger emoji. Remy saves the thread as it was, with its attachments, and everyone who works on the change reads it: the agent that makes it and the factory's agents that check and fix it ([ADR-0023](docs/adr/0023-factory-agents-read-the-slack-thread.md)).
_Avoid_: ticket, issue; report (what `remy report` sends)

**Reporter**:
The person who wrote about the problem in the Slack thread a Slack task came from. Remy tells them there when the change is checked on an environment ([ADR-0024](docs/adr/0024-the-slack-thread-hears-when-its-done.md)).
_Avoid_: requester (the user, who handed the thread to Remy), customer

**Waiting list**:
The one list of everything that needs the user now, most urgent first. `/queue` and `remy queue` show it; in code and docs it's the waiting list.
_Avoid_: queue, inbox, notifications

**Picker**:
The multiple-choice dialog a session asks the user with (Claude Code's `AskUserQuestion`). Remy posts it in the agent's thread, and a reply there answers it; the terminal can answer it too, and the first answer wins.
_Avoid_: menu, prompt, dialog

**Judgment call**:
A decision only a person should make, because a wrong call would be hard to take back: data lost, a security hole, money or access, others broken. Agents make every other call themselves and record it.
_Avoid_: approval, review

## Extensions

**Extension**:
A module that reacts to Remy's events and acts through its API.
_Avoid_: plugin (that is Claude Code's own packaging), add-on

**Linear issue**:
The issue in the team's Linear that stands for one of your PRs. Remy finds it, or creates it assigned to you, and moves it forward through the PR's phases: working, review, merged, done, or closed (canceled only if Remy created the issue) ([ADR-0017](docs/adr/0017-prs-tracked-in-linear.md)).
_Avoid_: ticket, task (a task is what an agent is started with); issue, on its own (see **Finding**)

## Factory

**Factory**:
The extension that takes a change from an agent's PR to verified on production.
_Avoid_: pipeline runner, CI

**Pipeline**:
A repo's ordered list of steps, defined in code next to the code it ships.
_Avoid_: workflow, recipe

**Auto-pickup**:
The factory starting your own new PRs on its own, found by polling GitHub, as if you had run `remy factory start` on each.
_Avoid_: autostart, watcher, auto-enroll

**Step**:
One stage of a pipeline: an agent step, a wait, a gate or an action.
_Avoid_: stage, job, task

**Verifier**:
An agent that checks a change it didn't write: its reviewers find what's wrong, its fixer fixes it, and it records a verdict.
_Avoid_: checker

**Reviewer**:
A verifier's subagent that looks for problems in a change through one lens (flow, reach or upkeep) and changes nothing.
_Avoid_: verifier, critic

**Finding**:
A problem a reviewer reports, with where it is and the evidence; the verifier sorts each one into fix, decided, person, noted (real, but listed instead of fixed) or dismissed.
_Avoid_: issue, comment

**Fixer**:
An agent that fixes what was found in a change it didn't write. Inside a review, the verifier hands it the confirmed findings; it commits and the verifier pushes. In the factory, it takes red CI or a failed step before the merge, pushes, and the pipeline runs again from its first step.
_Avoid_: author

**Resolver**:
An agent the factory starts when a PR conflicts with its base: it brings the PR up to date (merging the base in, or rebasing when the repo asks for it), resolves each conflict by what both sides meant, pushes, and the pipeline runs again from its first step.
_Avoid_: merger, rebaser

**Base**:
The branch a PR merges into: the trunk, or the branch of the PR below it in a stack.
_Avoid_: target, parent

**Verification skill**:
A skill a repo owns (`.claude/skills/verify-<app>/`) that launches the app in isolation, drives it the way a user does and captures evidence; the upkeep reviewer and `/remy:verify` follow it.
_Avoid_: test script, e2e suite

**Feature map**:
The folder `features/` inside a verification skill: an index and one file per user-facing feature, saying how to reach it, how to drive it and what end state proves it works.
_Avoid_: test plan, coverage list

**Final check**:
The one extra round of an until-clean step after its last allowed round of fixes: a fresh agent checks those fixes, and if it still fixes something, a person decides.
_Avoid_: release check, last round

**Release check**:
An agent step that decides whether a verified change goes to production on its own or waits for a person.
_Avoid_: release gate, approval

**Author**:
The person whose session or agent made a change; a failed production check is reported to them.
_Avoid_: owner, submitter

**Verdict**:
What an agent step reports when it's done: pass, fail or fixed, with a summary.
_Avoid_: result, review

**Autonomy level**:
How far Remy takes a change on its own: notify, verify, merge, deploy to dev, deploy to production.
_Avoid_: mode, trust level
