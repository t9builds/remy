/** Closing agents: removing a session and its worktree, and recording the ones closed because their PR merged. */
import type { Pr } from "../sdk/extension";
import type { Machine } from "../t3/machines";
import { settleRemoteThread } from "../t3/remote-threads";
import { settleThread } from "../t3/threads";
import { isThreadsOwn, listClaudeSessions } from "./agents";
import { removeWorktree, worktreeBranch } from "./git";
import { type Spawned, spawnedEntry } from "./spawned";

type Run = (cmd: string[]) => { ok: boolean; out: string };

const runSync: Run = (cmd) => {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: (r.stdout.toString() + r.stderr.toString()).trim() };
};

/**
 * Close a session: `claude rm` deletes it and its worktree; when that refuses (uncommitted or unpushed work),
 * `claude stop` ends it and the worktree stays. Returns what happened.
 */
function closeSession(id: string, run: Run = runSync): string {
  const rm = run(["claude", "rm", id]);
  return rm.ok
    ? "session and worktree removed"
    : run(["claude", "stop", id]).ok
      ? `stopped; worktree kept (${rm.out})`
      : `not removed (${rm.out})`;
}

/** What closing an agent in T3 reaches the machine through; tests fake it. */
export type ThreadWorld = {
  settle: (id: string) => Promise<void>;
  /** The same on a linked machine, whose running turn T3 stops itself. */
  settleRemote: (machine: Machine, id: string) => Promise<void>;
  /** Interrupt the turn the agent is in; false when its process isn't found. */
  interrupt: (agent: Spawned[string]) => Promise<boolean>;
  removeWorktree: typeof removeWorktree;
  sleep: (ms: number) => Promise<unknown>;
};

const realThreadWorld: ThreadWorld = {
  settle: (id) => settleThread(id),
  settleRemote: (machine, id) => settleRemoteThread(machine, id),
  interrupt: async (agent) => {
    const pid = (await listClaudeSessions().catch(() => [])).find((r) => isThreadsOwn(r, agent))?.pid;
    if (!pid) return false;
    process.kill(pid, "SIGINT");
    return true;
  },
  removeWorktree,
  sleep: (ms) => Bun.sleep(ms),
};

/** Settle a thread. T3 refuses while it runs and its command can't stop one, so the turn is interrupted first. */
async function settle(id: string, agent: Spawned[string], w: ThreadWorld) {
  try {
    return await w.settle(id);
  } catch (e) {
    if (!(await w.interrupt(agent))) throw e;
  }
  for (let i = 0; ; i++) {
    await w.sleep(500);
    try {
      return await w.settle(id);
    } catch (e) {
      if (i >= 20) throw e;
    }
  }
}

/**
 * Close an agent in T3: settle its thread, and remove its worktree unless that has work left. The thread's history
 * stays in T3, and a message sent there brings both back, but Remy no longer follows it.
 */
async function closeThread(id: string, agent: Spawned[string], w: ThreadWorld): Promise<string> {
  const machine = agent.t3?.machine;
  try {
    await (machine ? w.settleRemote(machine, id) : settle(id, agent, w));
  } catch (e: any) {
    return `not removed (${e?.message ?? e})`;
  }
  agent.closed = Date.now();
  // T3 has no call that removes a worktree on another machine; its own cleanup there does.
  if (machine) return `thread settled in T3 on ${machine.label}`;
  if (!agent.t3?.cwd) return "thread settled in T3";
  return (await w.removeWorktree(agent.repo, agent.t3.cwd, worktreeBranch(agent.label ?? "")))
    ? "thread settled in T3, worktree removed"
    : "stopped; worktree kept (uncommitted or unpushed work)";
}

/**
 * Close a session and, when it was closed because `merged` merged, mark its spawn record merged, which keeps it out of
 * `remy status` and lists it in `remy status --merged`. `spawned` is updated in place.
 */
export async function closeAndRecord(
  spawned: Spawned,
  s: { name: string; sessionId: string },
  merged?: Pr,
  run: Run = runSync,
  threadWorld: ThreadWorld = realThreadWorld,
): Promise<string> {
  const spawn = spawnedEntry(spawned, s.name, s.sessionId);
  const id = spawn?.id ?? s.sessionId;
  const cleanup = spawn?.t3 ? await closeThread(id, spawn, threadWorld) : closeSession(id, run);
  // Pin the record to this session's id, so a later session that reuses the name isn't taken for it.
  if (spawn && merged)
    Object.assign(spawn, { id, merged: { at: Date.now(), pr: merged.url, number: merged.number, cleanup } });
  return cleanup;
}

/**
 * Put what `closeAndRecord` recorded in `closed` into `now`, the records as they are after it: closing takes a while,
 * and `remy spawn` may have added an agent meanwhile.
 */
export function keepClosed(now: Spawned, closed: Spawned, s: { name: string; sessionId: string }) {
  const from = spawnedEntry(closed, s.name, s.sessionId);
  const to = from && Object.values(now).find((x) => x.startedAt === from.startedAt && x.repo === from.repo);
  if (to) Object.assign(to, { id: from.id, merged: from.merged, closed: from.closed });
}

/** Whether the session is an agent Remy closed because its PR merged. */
export const closedAsMerged = (spawned: Spawned, sessionId: string) =>
  Object.values(spawned).some((s) => s.merged && s.id && sessionId.startsWith(s.id));

export function formatMerged(spawned: Spawned): string {
  const rows = Object.entries(spawned)
    .filter(([, s]) => s.merged)
    .sort(([, a], [, b]) => b.merged!.at - a.merged!.at);
  if (!rows.length) return "No merged agents.";
  return rows
    .map(
      ([name, s]) =>
        `${name} · ${s.label ?? s.repo} · PR #${s.merged!.number} merged ${new Date(s.merged!.at).toLocaleString()} · ${s.merged!.cleanup} ${s.merged!.pr}`,
    )
    .join("\n");
}
