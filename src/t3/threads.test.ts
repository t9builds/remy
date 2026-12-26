import { expect, test } from "bun:test";
import { type T3, t3Error } from "./cli";
import { listThreads, sendToThread, startThread, statusOf } from "./threads";

const ok = (value: unknown) => ({ ok: true, out: JSON.stringify(value), err: "" });
const failed = (err: string) => ({ ok: false, out: "", err });
const link = "https://t3.example/threads/env/mcp%3A1";

/** A T3 that answers from `answers` in order and records what it was asked. */
function fakeT3(...answers: ReturnType<typeof ok>[]) {
  const calls: { args: string[]; stdin?: string }[] = [];
  const run: T3 = async (args, stdin) => (calls.push({ args, stdin }), answers.shift()!);
  return { calls, run };
}

const start = { repo: "/r", prompt: "--fix it", title: "basil · r-fix", model: "opus", effort: "high" };

test("a thread's status in Remy's words", () => {
  expect(statusOf({ status: "running" })).toBe("busy");
  expect(statusOf({ status: "running", waitingForInput: true })).toBe("waiting");
  expect(statusOf({ status: "completed" })).toBe("idle");
  expect(statusOf({ status: "completed", pendingBackgroundTasks: [{}] })).toBe("busy");
  expect(statusOf({ status: "completed", settled: true })).toBe("ended");
  expect(statusOf({ status: "interrupted" })).toBe("idle");
  expect(statusOf({ status: "failed" })).toBe("failed");
});

test("starting a thread in a worktree: the prompt over stdin, and where the thread runs", async () => {
  // T3 returns from the start before it has made the worktree.
  const shown = (status: string, worktreePath: string | null) => ok({ thread: { link, status, worktreePath } });
  const { calls, run } = fakeT3(ok({ threadId: "mcp:1" }), shown("preparing", null), shown("running", "/t3/w"));
  const worktree = { base: "origin/main", branch: "worktree-r-fix" };
  const started = await startThread({ ...start, worktree }, run, async () => {});
  expect(started).toEqual({ id: "mcp:1", link, cwd: "/t3/w" });
  expect(calls[0]!.stdin).toBe("--fix it");
  expect(calls[0]!.args.join(" ")).toBe(
    "thread start /r - --title basil · r-fix --provider claudeAgent --model opus --option effort=high --worktree origin/main --branch worktree-r-fix --json",
  );
});

test("a worktree T3 can't make isn't waited for", async () => {
  const shown = ok({ thread: { link, status: "failed", worktreePath: null } });
  const worktree = { base: "origin/main", branch: "worktree-r-fix" };
  const { run } = fakeT3(ok({ threadId: "mcp:1" }), shown);
  expect(await startThread({ ...start, worktree }, run)).toEqual({ id: "mcp:1", link, cwd: undefined });
});

test("a repo T3 doesn't know is added; a thread that runs is reported even if T3 can't show it", async () => {
  const { calls, run } = fakeT3(
    failed("No T3 Code project matches '/r'. Pass a project id."),
    { ok: true, out: "Added project", err: "" },
    ok({ threadId: "mcp:1" }),
    failed("gone"),
  );
  expect(await startThread(start, run)).toEqual({ id: "mcp:1", link: undefined, cwd: undefined });
  expect(calls[1]!.args).toEqual(["project", "add", "/r"]);
});

test("a repo another start added at the same moment is no error; one T3 won't take is", async () => {
  const unknown = failed("No T3 Code project matches '/r'.");
  const refused = failed("ProjectAlreadyExistsError");
  const raced = fakeT3(unknown, refused, ok({ threadId: "mcp:1" }), failed("gone"));
  expect(await startThread(start, raced.run)).toMatchObject({ id: "mcp:1" });
  expect(startThread(start, fakeT3(unknown, refused, unknown).run)).rejects.toThrow("couldn't add /r to T3");
});

test("any other refusal is the caller's, without a second try", async () => {
  const { calls, run } = fakeT3(failed("Model nope is not advertised by provider claudeAgent."));
  expect(startThread(start, run)).rejects.toThrow("Model nope is not advertised");
  expect(calls).toHaveLength(1);
});

test("a project T3 doesn't have has no threads; a T3 that doesn't answer is an error", async () => {
  expect(await listThreads("/r", fakeT3(failed("No T3 Code project matches '/r'.")).run)).toEqual([]);
  expect(listThreads("/r", fakeT3(failed("Could not reach the T3 Code server")).run)).rejects.toThrow(
    "Could not reach",
  );
});

test("a message goes over stdin", async () => {
  const { calls, run } = fakeT3(ok({}));
  await sendToThread("mcp:1", "-1 is fine", run);
  expect(calls).toEqual([{ args: ["thread", "send", "mcp:1", "-", "--json"], stdin: "-1 is fine" }]);
});

test("an error is its first line, and a server from before an update says what to do", () => {
  expect(t3Error(failed("Nope: reason\n    at file:///x"))).toBe("Nope: reason");
  expect(t3Error(failed("[21:00] ERROR (#1): ServerOwnsDatabaseError: …"))).toContain("restart it");
});
