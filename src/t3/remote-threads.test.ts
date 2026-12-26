import { expect, test } from "bun:test";
import { type CallTool, ToolError } from "./mcp";
import { readRemoteThread, settleRemoteThread, startRemoteThread } from "./remote-threads";

const machine = { id: "env-1", label: "Laptop" };
const start = {
  machine,
  project: "p1",
  title: "basil · api-fix",
  prompt: "Fix it",
  model: "opus",
  effort: "high",
  mode: "auto",
  worktree: { base: "origin/main", branch: "worktree-api-fix" },
};

/** A T3 with one answer per tool, and what it was asked. */
function fake(answers: Record<string, (args: any) => unknown>) {
  const asked: { tool: string; args: any }[] = [];
  const call: CallTool = async (tool, args) => {
    asked.push({ tool, args });
    return answers[tool]?.(args);
  };
  return { asked, call };
}
const lost = () => {
  throw new ToolError("The reply was lost. The call may still have run there.", true);
};

test("a thread starts in a worktree on the machine, in the mode asked for, and has a link to open it", async () => {
  const { asked, call } = fake({ t3_thread_launch: () => ({ threadId: "mcp:1", runId: "r1" }) });
  expect(await startRemoteThread(start, call)).toEqual({
    id: "mcp:1",
    run: "r1",
    link: "https://app.t3.codes/threads/env-1/mcp%3A1",
  });
  expect(asked[0]!.args).toMatchObject({
    environmentId: "env-1",
    projectId: "p1",
    runtimeMode: "auto",
    workspaceStrategy: { type: "worktree", baseRef: "origin/main", branch: "worktree-api-fix", startFromOrigin: true },
  });
});

test("when the answer is lost, the thread T3 has for the request is the one that started", async () => {
  const { asked, call } = fake({
    t3_thread_launch: lost,
    t3_thread_list: () => ({ threads: [{ threadId: "mcp:1", latestRunId: "r1" }] }),
  });
  expect(await startRemoteThread(start, call)).toMatchObject({ id: "mcp:1", run: "r1" });
  expect(asked[1]!.args.clientRequestId).toBe(asked[0]!.args.clientRequestId);
});

test("when T3 can't say whether it started, the error says so", async () => {
  const { call } = fake({ t3_thread_launch: lost, t3_thread_list: () => ({ threads: [] }) });
  expect(startRemoteThread(start, call)).rejects.toMatchObject({ mayHaveRun: true });
});

const read = (thread: object, runs: object[] = [], items: object[] = []) => ({
  thread: { status: "completed", settled: false, archived: false, branch: "b", pendingRequestCount: 0, ...thread },
  recentRuns: runs,
  items,
});
const said = (text: string, runId: string) => ({ type: "assistant_message", runId, text });
const look = (r: unknown) => readRemoteThread(machine, "mcp:1", fake({ t3_thread_read: () => r }).call);

test("a finished turn comes with the last thing the agent said in it", async () => {
  const runs = [
    { runId: "r1", ordinal: 1, status: "completed" },
    { runId: "r2", ordinal: 2, status: "completed" },
  ];
  const t = await look(read({}, runs, [said("old", "r1"), said("on it", "r2"), said("done", "r2")]));
  expect(t).toEqual({
    status: "idle",
    branch: "b",
    error: undefined,
    turn: { id: "r2", last: "done" },
    question: undefined,
  });
});

test("a question, a running turn and a failed one", async () => {
  expect(await look(read({ pendingRequestCount: 1, pendingQuestionRequestIds: ["q1"] }))).toMatchObject({
    status: "waiting",
    question: "q1",
  });
  const running = [{ runId: "r1", ordinal: 1, status: "running" }];
  expect(await look(read({ status: "running" }, running))).toMatchObject({ status: "busy", turn: undefined });
  const failed = [{ runId: "r1", ordinal: 1, status: "failed" }];
  const limit = read({ status: "failed", lastErrorClass: "usage_limit" }, failed, [
    said("You've hit your limit", "r1"),
  ]);
  // Word for word, so the factory sees the usage limit.
  expect(await look(limit)).toMatchObject({ status: "failed", error: "You've hit your limit" });
  expect(await look(read({ status: "failed", lastErrorClass: "provider_error" }, failed))).toMatchObject({
    error: "provider_error",
  });
});

test("an archived or deleted thread is gone; a machine that doesn't answer says nothing about it", async () => {
  expect(await look(read({ archived: true }))).toBeUndefined();
  const gone = fake({
    t3_thread_read: () => {
      throw new ToolError("no such thread", false, "thread_not_found");
    },
  });
  expect(await readRemoteThread(machine, "mcp:1", gone.call)).toBeUndefined();
  expect(readRemoteThread(machine, "mcp:1", fake({ t3_thread_read: lost }).call)).rejects.toThrow();
});

test("settling a running thread stops it first and waits until T3 lets it go", async () => {
  let refusals = 2;
  const { asked, call } = fake({
    t3_thread_read: () => read({ status: "running" }),
    t3_thread_organize: () => {
      if (refusals-- > 0) throw new ToolError("still running");
    },
  });
  await settleRemoteThread(machine, "mcp:1", call, async () => {});
  expect(asked.map((a) => a.tool)).toEqual([
    "t3_thread_read",
    "t3_thread_interrupt",
    "t3_thread_organize",
    "t3_thread_organize",
    "t3_thread_organize",
  ]);
});
