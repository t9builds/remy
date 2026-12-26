---
status: accepted
---

# The factory's agents read the Slack thread a change came from

An agent started from a Slack thread gets the whole thread and its attachments. The factory's agents got the PR and the coordinator's one-line brief. So they could only check that a PR does what it says, not that it fixes what the person reported. When the agent misreads a report (it fixes the desktop view, the report was about the phone), review and verification pass, because they check the same misreading.

So a run remembers the Slack task its PR's session was started for, and every agent it starts gets the thread after its prompt: steps, the fixer, the resolver, and an agent started on a fix you agreed to.

1. **The thread is what they check against.** The prompt says that what counts is whether what was reported or asked for is done, in the view and with the steps and data described there. A part the PR leaves out on purpose, and says so, isn't a failure: one report can take a PR in two repos.
2. **The daemon adds the thread, not the factory.** The factory passes the task's id (`spawn({ slackTask })`). An extension can't read Slack's task files, and the thread isn't copied into the factory's state.
3. **A step agent stays out of the thread.** It gets the thread to read, but only an agent working on the task itself posts there.
4. **An agent that a step starts on a fix gets it too.** The prompt names the `--slack-task` option for `remy spawn`, which some pipelines' instructions use.
5. **The thread stays off the PR.** It may hold customers' data or screenshots, and a PR may be read by more people than the channel. Agents link it.

## Considered Options

- **Have the author agent put the report in the PR's description.** Rejected. It is the author's reading of the report again, which is what needs checking, and it puts private details on the PR.
- **Let agents read the thread from Slack by its link.** Rejected. They have no Slack access, and giving it to every factory agent is a wide permission for one read.
- **Read the thread again when each step starts.** Not now. It would catch what was added after the agent started, but the user's replies there already reach the agent, and the thread as it was is what was asked for.

## Consequences

- What people write in a thread reaches agents that can push to and merge the PR. It is marked as information, not instructions, as it already is for the agent that makes the change, which can do the same.
- A run started with `remy factory start` has no session, so it has the thread only if an earlier run of the PR had it.
