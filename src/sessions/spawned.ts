/** ~/.remy/spawned.json: the agents `remy spawn` started, what for, and which of them Remy closed because their PR merged. */
import { sep } from "node:path";
import type { Effort } from "../sdk/factory";
import type { Machine } from "../t3/machines";

/** How a merged agent was closed (close.ts). */
type Merged = { at: number; pr: string; number: number; cleanup: string };

type T3Thread = {
  title: string;
  link?: string;
  /** The worktree T3 made for it, on this machine. */
  cwd?: string;
  /** The linked machine it runs on, whose hooks don't reach this one: daemon/remote-agents.ts follows it instead. */
  machine?: Machine;
  /** A remote agent's first turn, which returns its verdict when it works on a factory step. */
  run?: string;
  /** The last of its turns Remy has told about, and whether it has taken its verdict. */
  toldTurn?: string;
  reported?: boolean;
};

export type Spawned = Record<
  string,
  {
    id?: string;
    /** Claude Code's full session id and its transcript, kept from its first hook event (`noteSession`). */
    sessionId?: string;
    transcript?: string;
    repo: string;
    /** Descriptive name from repo and task, e.g. "api-fix-login-timeout"; also the worktree's name. */
    label?: string;
    task: string;
    startedAt: number;
    /** The Slack thread the task came from, kept for the daemon to answer in; sessions/ only stores it. */
    slack?: { workspace: string; channel: string; threadTs: string; task: string };
    /** An agent the factory started for a pipeline step, and the PR it is for. */
    role?: string;
    pr?: string;
    step?: string;
    /** What it was started on (`claude --model`, `--effort`), from its step's `models`. */
    model?: string;
    effort?: Effort;
    /** An agent that runs as a T3 Code thread: `id` is then the thread's. */
    t3?: T3Thread;
    /** When Remy closed an agent in T3, whose thread stays there: it isn't listed again. */
    closed?: number;
    /** Set when its PR merged and remy closed the session (close.ts); such sessions are left out of snapshots. */
    merged?: Merged;
  }
>;

/**
 * The spawn record of a session: by its id (`spawn` stores the short id `claude --bg` prints), else by name.
 * Kitchen names get reused, so a record with an id must match the session's id.
 */
export function spawnedEntry(spawned: Spawned, name: string, sessionId: string) {
  const byId = Object.values(spawned).find((s) => s.id && sessionId.startsWith(s.id));
  if (byId) return byId;
  const s = spawned[name];
  return s && !s.id ? s : undefined;
}

/**
 * Keep a spawned agent's full session id and transcript path, from a hook event of it; true when that changed the
 * record. `spawn` knows only the short id, and events.jsonl drops old lines, so this is what lets `remy trace` find an
 * agent's transcript later. An agent in T3 goes by its thread's id; `claudeSession` is then Claude Code's.
 */
export function noteSession(spawned: Spawned, sessionId: string, transcript?: string, claudeSession = sessionId) {
  const s = Object.values(spawned).find((x) => x.id && sessionId?.startsWith(x.id));
  if (!s || (s.sessionId === claudeSession && (s.transcript || !transcript))) return false;
  // `/clear` in T3 gives a thread a new Claude Code session, with a transcript of its own.
  if (s.sessionId && s.sessionId !== claudeSession) s.transcript = undefined;
  s.sessionId = claudeSession;
  s.transcript ??= transcript;
  return true;
}

/** The record of the agent that runs in the T3 thread `threadId`. */
export const threadAgent = (spawned: Spawned, threadId: string | undefined) =>
  threadId ? Object.values(spawned).find((s) => s.t3 && s.id === threadId) : undefined;

/**
 * The folder that decides which workspace a session in `cwd` reports to. T3 makes worktrees in a folder of its own, so
 * for an agent there it's the agent's repo, which a workspace's `paths` cover.
 */
export function routedFolder(spawned: Spawned, cwd: string | undefined) {
  const inside = (dir: string) => cwd === dir || cwd?.startsWith(dir + sep);
  return Object.values(spawned).find((s) => s.t3?.cwd && inside(s.t3.cwd))?.repo ?? cwd;
}
