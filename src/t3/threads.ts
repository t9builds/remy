/** T3 Code threads as Remy uses them: start one for an agent, list what they are doing, message one, settle one. */
import { type T3, t3, t3Error } from "./cli";

/** busy, idle and waiting as Claude Code's own sessions have them; `failed`: its last turn broke off with an error. */
export type ThreadStatus = "busy" | "idle" | "waiting" | "failed" | "ended";

export type Thread = { id: string; title: string; link: string; status: ThreadStatus; error?: string };

type ListedThread = {
  threadId: string;
  title: string;
  link: string;
  status: string;
  waitingForInput?: boolean;
  blockedOnThreadWait?: boolean;
  pendingBackgroundTasks?: unknown[];
  settled?: boolean;
};
type ShownThread = {
  thread: { link: string; status: string; worktreePath: string | null; branch: string | null };
  error: string | null;
};

const WORKING = new Set(["preparing", "queued", "starting", "running"]);

/** A thread the user settled is `ended`, like a background session whose process is gone: a message brings it back. */
export function statusOf(t: Omit<ListedThread, "threadId" | "title" | "link">): ThreadStatus {
  if (t.waitingForInput) return "waiting";
  // Its turn is over, but it goes on by itself once a background command or another thread it waits for is done.
  if (WORKING.has(t.status) || t.blockedOnThreadWait || t.pendingBackgroundTasks?.length) return "busy";
  if (t.settled) return "ended";
  return t.status === "failed" ? "failed" : "idle";
}

async function call<T>(run: T3, args: string[], stdin?: string): Promise<T> {
  const r = await run([...args, "--json"], stdin);
  if (!r.ok) throw new Error(t3Error(r));
  return JSON.parse(r.out) as T;
}

const show = (id: string, run: T3) => call<ShownThread>(run, ["thread", "show", id, "--messages", "1"]);

/** What a thread is before T3 has made its worktree. */
const NOT_THERE_YET = new Set(["preparing", "queued", "starting"]);
/** A big repo's checkout takes T3 a while. */
const WORKTREE_TIMEOUT_MS = 60_000;

/**
 * A thread as T3 shows it once its worktree is there: `thread start` returns before that, and Remy finds the agent's
 * branch and PR, and later removes the worktree, by its path.
 */
async function showPlaced(id: string, run: T3, sleep: (ms: number) => Promise<unknown>) {
  for (let waited = 0; ; waited += 500) {
    const shown = await show(id, run);
    const { worktreePath, status } = shown.thread;
    if (worktreePath || !NOT_THERE_YET.has(status) || waited >= WORKTREE_TIMEOUT_MS) return shown;
    await sleep(500);
  }
}

const noProject = (e: unknown) => e instanceof Error && e.message.startsWith("No T3 Code project matches");

/**
 * Start a thread in the T3 project for the checkout `repo`, which is added when T3 doesn't have it yet. `worktree`: in
 * a new worktree on the new branch `branch`, made by T3 in its own folder. The prompt goes over stdin, so its length
 * and a leading dash don't matter.
 */
export async function startThread(
  o: {
    repo: string;
    prompt: string;
    title: string;
    model: string;
    effort: string;
    worktree?: { base: string; branch: string };
  },
  run: T3 = t3,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<{ id: string; link?: string; cwd?: string }> {
  const args = ["thread", "start", o.repo, "-", "--title", o.title];
  args.push("--provider", "claudeAgent", "--model", o.model, "--option", `effort=${o.effort}`);
  if (o.worktree) args.push("--worktree", o.worktree.base, "--branch", o.worktree.branch);
  const start = () => call<{ threadId: string }>(run, args, o.prompt);
  const { threadId: id } = await start().catch(async (e) => {
    if (!noProject(e)) throw e;
    const added = await run(["project", "add", o.repo]);
    // Another agent's start may have added it at the same moment, so only a second refusal counts.
    return start().catch((again) => {
      throw noProject(again) ? new Error(`couldn't add ${o.repo} to T3: ${t3Error(added)}`) : again;
    });
  });
  // The thread runs by now, so an agent whose link or folder T3 can't tell must still be recorded.
  const shown = await (o.worktree ? showPlaced(id, run, sleep) : show(id, run)).catch(() => undefined);
  return { id, link: shown?.thread.link, cwd: shown?.thread.worktreePath ?? undefined };
}

/** Every thread of the T3 project for the checkout `repo`, archived ones left out; none when T3 has no such project. */
export async function listThreads(repo: string, run: T3 = t3): Promise<Thread[]> {
  const rows = await call<ListedThread[]>(run, ["thread", "list", "--project", repo]).catch((e) => {
    if (noProject(e)) return [];
    throw e;
  });
  return rows.map((t) => ({ id: t.threadId, title: t.title, link: t.link, status: statusOf(t) }));
}

/** Why a thread's last turn failed. */
export const threadError = async (id: string, run: T3 = t3) =>
  (await show(id, run).catch(() => undefined))?.error ?? undefined;

/** Message a thread: its next turn, the answer to what it asks, or a settled thread brought back. */
export async function sendToThread(id: string, text: string, run: T3 = t3) {
  await call(run, ["thread", "send", id, "-"], text);
}

/** Take a thread off T3's active list; T3 refuses while it runs. Its history stays, and so does its worktree. */
export async function settleThread(id: string, run: T3 = t3) {
  await call(run, ["thread", "settle", id]);
}
