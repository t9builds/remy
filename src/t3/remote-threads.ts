/** Threads on a linked machine: what threads.ts does for this one through the `t3` command, through T3's tools. */
import type { Machine } from "./machines";
import { type CallTool, callTool, ToolError } from "./mcp";
import { statusOf, type ThreadStatus } from "./threads";

type Read = {
  thread: {
    status: string;
    settled: boolean;
    archived: boolean;
    branch: string | null;
    pendingRequestCount: number;
    pendingQuestionRequestIds?: string[];
    blockedOnThreadWait?: boolean;
    pendingBackgroundTasks?: unknown[];
    lastErrorClass?: string | null;
  };
  /** Newest first. */
  recentRuns: { runId: string; ordinal: number; status: string }[];
  items: { type: string; runId: string | null; text: string | null }[];
};

export type RemoteThread = {
  status: ThreadStatus;
  branch?: string;
  /** Why its last turn failed. */
  error?: string;
  /** Its newest finished turn, and the last thing the agent said in it. */
  turn?: { id: string; last?: string };
  /** The question it waits on. */
  question?: string;
};

export type RemoteStart = {
  machine: Machine;
  project: string;
  title: string;
  prompt: string;
  model: string;
  effort: string;
  /** T3's runtime mode, no broader than what the link to the machine allows. */
  mode: string;
  worktree: { base: string; branch: string };
  /** JSON Schema of the result the first turn has to return (`threadResult`). */
  result?: object;
};

/** Where T3's web app opens a thread; the tools return a link only T3 itself can follow. */
const linkTo = (machine: Machine, id: string) => `https://app.t3.codes/threads/${machine.id}/${encodeURIComponent(id)}`;

/** Setting up a worktree on a machine at the other end of a slow line takes a while. */
const START_TIMEOUT_MS = 90_000;

/**
 * Start a thread on a linked machine. When the answer is lost, T3 is asked whether the thread is there, so a caller
 * that goes on to another machine doesn't start the work twice; an error with `mayHaveRun` means nobody can tell.
 */
export async function startRemoteThread(o: RemoteStart, call: CallTool = callTool) {
  const request = crypto.randomUUID();
  const at = { environmentId: o.machine.id };
  const launch = {
    ...at,
    projectId: o.project,
    title: o.title,
    message: o.prompt,
    modelSelection: { instanceId: "claudeAgent", model: o.model, options: { effort: o.effort } },
    runtimeMode: o.mode,
    workspaceStrategy: {
      type: "worktree",
      baseRef: o.worktree.base,
      branch: o.worktree.branch,
      startFromOrigin: true,
    },
    outputSchema: o.result,
    clientRequestId: request,
  };
  const { threadId, runId } = (await call("t3_thread_launch", launch, START_TIMEOUT_MS).catch(async (e) => {
    if (!(e instanceof ToolError && e.mayHaveRun)) throw e;
    const query = { ...at, projectId: o.project, clientRequestId: request };
    const { threads } = (await call("t3_thread_list", query).catch(() => ({ threads: [] }))) as {
      threads: { threadId: string; latestRunId?: string }[];
    };
    if (!threads[0]) throw e;
    return { threadId: threads[0].threadId, runId: threads[0].latestRunId };
  })) as { threadId: string; runId?: string };
  return { id: threadId, run: runId, link: linkTo(o.machine, threadId) };
}

/** What T3 says of a turn that failed; Claude Code's own notice of a usage limit is the agent's last message. */
const failure = (kind: string | null | undefined, last: string | undefined) =>
  kind === "usage_limit" ? (last ?? "You've hit your usage limit") : [kind, last].filter(Boolean).join(": ");

/** A thread as it is now; undefined when it was archived or deleted. */
export async function readRemoteThread(
  machine: Machine,
  id: string,
  call: CallTool = callTool,
): Promise<RemoteThread | undefined> {
  const query = { environmentId: machine.id, threadId: id, limit: 20, runLimit: 5, maxCharsPerItem: 20_000 };
  const read = (await call("t3_thread_read", query).catch((e) => {
    if (e instanceof ToolError && e.code === "thread_not_found") return undefined;
    throw e;
  })) as Read | undefined;
  if (!read || read.thread.archived) return undefined;
  const t = read.thread;
  const newest = read.recentRuns.reduce<Read["recentRuns"][number] | undefined>(
    (a, b) => (a && a.ordinal > b.ordinal ? a : b),
    undefined,
  );
  const last = read.items.findLast((i) => i.type === "assistant_message" && i.runId === newest?.runId)?.text;
  const status = statusOf({ ...t, waitingForInput: t.pendingRequestCount > 0 });
  return {
    status,
    branch: t.branch ?? undefined,
    error: status === "failed" ? failure(t.lastErrorClass, last ?? undefined) : undefined,
    turn: newest?.status === "completed" ? { id: newest.runId, last: last ?? undefined } : undefined,
    question: t.pendingQuestionRequestIds?.[0],
  };
}

/** The result the turn `run` was started to return, once the agent has submitted it. T3 checked it against the schema. */
export async function threadResult(machine: Machine, id: string, run: string, call: CallTool = callTool) {
  const query = { environmentId: machine.id, threadId: id, runId: run, timeoutMs: 1 };
  return ((await call("t3_thread_wait", query)) as { output?: unknown }).output;
}

export type Question = {
  id: string;
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
};

export async function readQuestions(machine: Machine, id: string, requestId: string, call: CallTool = callTool) {
  const query = { environmentId: machine.id, threadId: id, action: "read", requestId };
  return ((await call("t3_pending_request", query)) as { questions: Question[] }).questions;
}

/** Answer what the thread waits on; `answers` by question id. */
export async function answerQuestions(
  machine: Machine,
  id: string,
  requestId: string,
  answers: Record<string, string>,
  call: CallTool = callTool,
) {
  await call("t3_pending_request", { environmentId: machine.id, threadId: id, action: "respond", requestId, answers });
}

export async function sendToRemoteThread(machine: Machine, id: string, text: string, call: CallTool = callTool) {
  await call("t3_thread_send", { environmentId: machine.id, threadId: id, message: text });
}

/** Stop what the thread is doing and take it off T3's active list. Its history stays, and T3 there keeps the worktree. */
export async function settleRemoteThread(
  machine: Machine,
  id: string,
  call: CallTool = callTool,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
) {
  const thread = { environmentId: machine.id, threadId: id };
  const settle = () => call("t3_thread_organize", { ...thread, action: "settle" });
  const running = await readRemoteThread(machine, id, call);
  if (!running) return;
  if (running.status !== "busy" && running.status !== "waiting") return void (await settle());
  await call("t3_thread_interrupt", { ...thread, stop: true });
  for (let i = 0; ; i++) {
    await sleep(500);
    try {
      return void (await settle());
    } catch (e) {
      if (i >= 20) throw e;
    }
  }
}
