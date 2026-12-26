import { expect, test } from "bun:test";
import type { Pr } from "../sdk/extension";
import type { SessionView, Snapshot } from "./snapshot";
import { formatWaitingList, questionOf, waitingListOf } from "./waiting-list";

let n = 0;
const session = (over: Partial<SessionView> = {}): SessionView => {
  n++;
  return {
    sessionId: `s${n}`,
    name: `n${n}`,
    kind: "background",
    status: "idle",
    cwd: "/r",
    startedAt: n,
    spawned: true,
    ...over,
  };
};
const snap = (...sessions: SessionView[]): Snapshot => ({ takenAt: 0, sessions });
const pr = (over: Partial<Pr> = {}): Pr => ({
  number: 7,
  url: "https://github.com/o/r/pull/7",
  title: "t",
  state: "OPEN",
  draft: false,
  review: "",
  ci: "pass",
  failing: [],
  ...over,
});
const stop = (text: string, ts = 1) => ({ event: "Stop", ts, text });

test("questionOf ignores sign-offs that follow a question", () => {
  expect(questionOf("All green. Did that help? If you need anything else, I'm here.")).toBeUndefined();
  expect(questionOf("Merged. Anything else? When you're ready, I can open the next PR.")).toBeUndefined();
  expect(questionOf("Fixed the flaky test. Why was it flaky? After you pulled main it passes.")).toBeUndefined();
});

test("questionOf finds the last line that asks something", () => {
  expect(questionOf("Done.\n\n**Which table should I use?**\nI can also do both.")).toBe("Which table should I use?");
  expect(questionOf("All tests pass.")).toBeUndefined();
  expect(questionOf(undefined)).toBeUndefined();
});

test("ranks questions, then red CI, then reviews, then ready PRs, then agents without a PR", () => {
  const q = waitingListOf(
    snap(
      session({ name: "ready", pr: pr() }),
      session({ name: "nopr" }),
      session({ name: "red", pr: pr({ ci: "fail", failing: ["tests"] }) }),
      session({ name: "asks", lastEvent: stop("Should I drop the column?") }),
      session({ name: "review", pr: pr({ review: "CHANGES_REQUESTED" }) }),
      session({
        name: "perm",
        status: "waiting",
        lastEvent: { event: "Notification", type: "permission_prompt", ts: 1 },
      }),
    ),
  );
  expect(q.map((i) => `${i.rank}:${i.session}`)).toEqual([
    "0:asks",
    "0:perm",
    "1:red",
    "2:review",
    "3:ready",
    "4:nopr",
  ]);
  expect(q[0]!.why).toBe('asks: "Should I drop the column?"');
  expect(q[1]!.action).toBe('reply "resume", or `claude attach perm`');
});

test("a picker asks its question, answered in the agent's thread", () => {
  const [it] = waitingListOf(
    snap(
      session({
        name: "picks",
        status: "waiting",
        lastEvent: { event: "PermissionRequest", type: "AskUserQuestion", ts: 1, text: "Which framework?" },
      }),
    ),
  );
  expect(it).toMatchObject({ rank: 0, why: 'asks: "Which framework?"', action: "reply to its thread" });
});

test("leaves out busy sessions, pending CI, closed PRs and interactive sessions with nothing to show", () => {
  const q = waitingListOf(
    snap(
      session({ status: "busy", pr: pr({ ci: "fail" }), lastEvent: stop("ok?") }),
      session({ pr: pr({ ci: "pending" }) }),
      session({ pr: pr({ state: "MERGED" }) }),
      session({ spawned: false, kind: "interactive" }),
    ),
  );
  expect(q).toEqual([]);
});

test("formats one line per item and counts the busy ones", () => {
  const busy = session({ status: "busy" });
  const red = session({ name: "risotto", about: "fix login timeout", pr: pr({ ci: "fail", failing: ["unit"] }) });
  const s = snap(busy, red);
  const text = formatWaitingList(waitingListOf(s), s.sessions);
  expect(text).toBe(
    '*Waiting on you (1)*\n🟠 *<https://github.com/o/r/pull/7|risotto>* · CI failing: unit → reply "fix CI"\n      _fix login timeout_\n_1 more working on their own_',
  );
  expect(formatWaitingList([], [busy])).toBe("✅ *Nothing waits on you.*\n_1 more working on their own_");
});

test("questionOf finds a question that goes on to tell the user what happens next", () => {
  expect(
    questionOf("What's your favourite colour? Once you tell me, I'll write it to `colour.txt` in the repo root."),
  ).toBe("What's your favourite colour?");
  expect(questionOf("Done.\nShould I also update the docs? If you say yes, I'll open a second PR.")).toBe(
    "Should I also update the docs?",
  );
  // Only on the turn's last line, and only when the rest speaks to the user.
  expect(questionOf("Is the 5? Not sure, but tests pass.")).toBeUndefined();
  expect(questionOf("Which one? Let me know and I'll go on.")).toBe("Which one?");
  expect(questionOf("Which one? Once you pick, I'll go on.\nAll tests pass.")).toBeUndefined();
  expect(questionOf("Opened https://x.dev/a?b=1 for you. Done.")).toBeUndefined();
});

test("a question followed by text that doesn't address the user isn't a question", () => {
  expect(questionOf("Is the migration safe? Yes, and you can merge it.")).toBeUndefined();
  expect(questionOf("Is it 5? Not sure, but your tests pass.")).toBeUndefined();
  expect(questionOf("Done. Did that help? I am here if you need more.")).toBeUndefined();
});

test("a question followed by what happens next shows without the text before it", () => {
  expect(questionOf("Done. Which one? Let me know.")).toBe("Which one?");
  expect(questionOf("Opened `a.b`. Is it ok? Fine. Which one? Once you pick, I'll go on.")).toBe("Which one?");
});

test("questionOf skips question marks in URLs and code, and keeps the wording", () => {
  expect(questionOf("Opened PR: https://github.com/o/r/pull/7?w=1\nCI is green.")).toBeUndefined();
  expect(questionOf("Renamed `get_user?` to `fetch_user`. Done.")).toBeUndefined();
  expect(questionOf("Is the 5? Not sure, but tests pass.")).toBeUndefined();
  expect(questionOf("Shall I merge https://github.com/o/r/pull/7?")).toBe(
    "Shall I merge https://github.com/o/r/pull/7?",
  );
  expect(questionOf("- Should I rename `snake_case` in C#?")).toBe("Should I rename `snake_case` in C#?");
  expect(questionOf('> Which one, "a" or "b?"')).toBe('Which one, "a" or "b?"');
});

test("a permission prompt offers resume for a background session, the terminal for a terminal one", () => {
  const waiting = (kind: string) =>
    session({ kind, status: "waiting", lastEvent: { event: "Notification", ts: 1, type: "permission_prompt" } });
  const bgSession = waiting("background");
  const bg = waitingListOf(snap(bgSession))[0];
  expect(bg?.why).toBe("wants a permission");
  expect(bg?.action).toBe(`reply "resume", or \`claude attach ${bgSession.name}\``);
  expect(waitingListOf(snap(waiting("terminal")))[0]?.action).toBe("answer it in its terminal");
});

test("a permission prompt on a factory agent doesn't offer resume, which `remy resume` refuses", () => {
  const factory = session({
    kind: "background",
    role: "verify",
    status: "waiting",
    lastEvent: { event: "Notification", ts: 1, type: "permission_prompt" },
  });
  expect(waitingListOf(snap(factory))[0]?.action).toBe(`\`claude attach ${factory.name}\``);
});

test("an agent in T3 that failed, asks for a permission or can't be seen, with the way to its thread", () => {
  const t3 = (over: Partial<SessionView>) => session({ kind: "t3", link: "https://t3/1", ...over });
  const sessions = [
    t3({ name: "failed", status: "failed", error: "exited with code 143" }),
    t3({
      name: "perm",
      status: "waiting",
      lastEvent: { event: "Notification", type: "permission_prompt", ts: 1 },
    }),
    t3({ name: "down", status: "unreachable" }),
    t3({ name: "step", status: "failed", role: "factory" }),
    t3({ name: "works", status: "busy" }),
  ];
  const items = waitingListOf(snap(...sessions));
  expect(items.map((i) => [i.session, i.why, i.action])).toEqual([
    ["perm", "wants a permission", "answer it in T3"],
    ["failed", "failed: exited with code 143", 'reply "resume"'],
    ["down", "T3 doesn't answer", "check that its server runs"],
  ]);
  expect(formatWaitingList(items.slice(1, 2))).toContain('reply "resume" · <https://t3/1|T3>');
  expect(formatWaitingList(items.slice(1, 2), [], true)).toContain("(T3: https://t3/1)");
});
