---
status: accepted
---

# The Slack thread a change came from hears when it's done, not each step

A change started from a Slack thread posted every factory verdict in that thread: "review fixed what it found", "verify-dev passed", each with a summary written for a developer. The person who reported the problem got a stream they can't read, and never the one thing they want to know: that it works now.

So for a run with a Slack task:

1. **The reporter is told once per environment.** When a step that checks an environment after the merge passes, Remy posts in the thread, mentions the reporter and says it's done and checked there. The checking agent writes one or two plain sentences with `remy report <step> pass --for-reporter "…"`; Remy adds the rest and decides whether, where and to whom it goes.
2. **Only when the agent saw it.** The agent leaves the sentences out when part of the report is still open, such as the other repo's PR, or it couldn't check it. Then Remy says nothing there. A message that is wrong costs more than one that is missing.
3. **Progress isn't posted.** Verdicts, fixes and "through the factory" stay out of the thread. The PR has the review and the evidence, `remy factory` where it stands.
4. **What needs the user goes to their DM.** When the run holds, for whatever reason, or a check after the merge fails with `notify-author`, they get one message there.

The reporter is who wrote the message the user reacted to, or who started the thread they mentioned the bot in. An app's post has nobody to mention.

Runs without a Slack task are unchanged: their verdicts go to the session's thread in the DM.

## Considered Options

- **Post the check's summary to the thread.** Rejected. It is written for whoever decides on the PR, and it is there on every pass, also when the report is only partly done.
- **Let the agent post to Slack.** Rejected. It would need a token, and the wording around the message, the mention and "once" would be up to it ([ADR-0007](0007-deterministic-where-possible.md)).
- **Move the verdicts to the DM.** Rejected. That is the same stream in another place, and only a few of them need an answer.
- **Attach a screenshot.** Not now. It needs another Slack scope (`files:write`) and a check that the picture shows nobody else's data. The evidence is on the PR.

## Consequences

- What an agent wrote is posted to a channel others read, without the user seeing it first. It can't ping anyone (mentions in it are defused), and the prompt keeps it to what the thread already says.
- A repo whose pipeline checks no environment after the merge never tells the reporter. The merge itself is still said in the thread.
- One report fixed by two PRs is told by the check that finds all of it done, usually the later one.
- Tasks saved before this have no reporter, so their message mentions nobody.
