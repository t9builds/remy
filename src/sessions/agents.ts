/** The sessions there are: those Claude Code itself lists (`claude agents --json`), and Remy's agents in T3 Code. */
import { readJson } from "../shared/json-file";
import { PATHS } from "../shared/paths";
import type { T3 } from "../t3/cli";
import type { CallTool } from "../t3/mcp";
import { readRemoteThread } from "../t3/remote-threads";
import { listThreads, type Thread, threadError } from "../t3/threads";
import { run } from "./run";
import type { Spawned } from "./spawned";

export type AgentRow = {
  sessionId: string;
  name: string;
  /** `background` or `interactive` as Claude Code has it, or `t3`: an agent Remy started as a T3 Code thread. */
  kind: string;
  status?: string;
  cwd: string;
  startedAt: number;
  /** A background session's short id, the one `claude stop`, `logs` and `rm` take (they don't take the full id). */
  id?: string;
  /** The session's process. A background session whose process is gone has none, and no status. */
  pid?: number;
  /** A background session's state (working, blocked, done, stopped), kept after its process is gone. */
  state?: string;
  /** Where to open an agent in T3, and why its last turn failed there. */
  link?: string;
  error?: string;
  /** The linked machine an agent in T3 runs on, and its branch there: that checkout isn't on this machine. */
  machine?: string;
  branch?: string;
  /** Claude Code's own id of the session inside an agent's thread, while its process lives. */
  claudeSession?: string;
};

/** The sessions Claude Code lists; `all` adds the background sessions that are done or stopped. */
export async function listClaudeSessions(all = false): Promise<AgentRow[]> {
  const out = await run(["claude", "agents", "--json", ...(all ? ["--all"] : [])]);
  if (!out) throw new Error("`claude agents --json` failed; is Claude Code ≥ 2.1.224 on PATH?");
  return JSON.parse(out) as AgentRow[];
}

type OpenThread = Spawned[string] & { name: string; id: string; t3: NonNullable<Spawned[string]["t3"]> };

/** Remy's agents in T3 that it hasn't closed. */
const openThreads = (spawned: Spawned) =>
  Object.entries(spawned).flatMap(([name, s]) =>
    s.t3 && s.id && !s.merged && !s.closed ? [{ ...s, name } as OpenThread] : [],
  );

/**
 * One row per agent in T3, from what T3 says its thread does. An agent whose thread was archived or deleted there is
 * gone. When T3 doesn't answer (its server restarts), the agents are still there: they are `unreachable`, since a
 * missing row would mean they ended.
 */
export async function threadRows(spawned: Spawned, t3?: T3): Promise<AgentRow[]> {
  const agents = openThreads(spawned).filter((a) => !a.t3.machine);
  const byRepo = new Map(
    await Promise.all(
      [...new Set(agents.map((a) => a.repo))].map(
        async (repo): Promise<[string, Thread[] | undefined]> => [
          repo,
          await listThreads(repo, t3).catch(() => undefined),
        ],
      ),
    ),
  );
  const rows = agents.map(async (a): Promise<AgentRow[]> => {
    const threads = byRepo.get(a.repo);
    const thread = threads?.find((t) => t.id === a.id);
    if (threads && !thread) return [];
    return [
      {
        sessionId: a.id,
        name: a.name,
        kind: "t3",
        status: thread?.status ?? "unreachable",
        cwd: a.t3.cwd ?? a.repo,
        startedAt: a.startedAt,
        link: thread?.link ?? a.t3.link,
        error: thread?.status === "failed" ? await threadError(a.id, t3) : undefined,
      },
    ];
  });
  return (await Promise.all(rows)).flat();
}

/** `threadRows` for the agents on linked machines. `cwd` is the repo's checkout here, which decides the workspace. */
export async function remoteRows(spawned: Spawned, call?: CallTool): Promise<AgentRow[]> {
  const rows = openThreads(spawned).map(async (a): Promise<AgentRow[]> => {
    const machine = a.t3.machine;
    if (!machine) return [];
    const { thread, silent } = await readRemoteThread(machine, a.id, call).then(
      (thread) => ({ thread, silent: false }),
      () => ({ thread: undefined, silent: true }),
    );
    if (!thread && !silent) return [];
    return [
      {
        sessionId: a.id,
        name: a.name,
        kind: "t3",
        status: thread?.status ?? "unreachable",
        cwd: a.repo,
        startedAt: a.startedAt,
        link: a.t3.link,
        error: thread?.error,
        machine: machine.label,
        branch: thread?.branch,
      },
    ];
  });
  return (await Promise.all(rows)).flat();
}

/**
 * Whether a session Claude Code lists is the one inside an agent's thread: T3 runs Claude Code, whose own list has it
 * under the thread's title for as long as its process lives.
 */
export const isThreadsOwn = (row: Pick<AgentRow, "sessionId" | "name">, agent: Spawned[string]) =>
  !!agent.t3 && (row.sessionId === agent.sessionId || row.name === agent.t3.title);

/** Claude Code's sessions with those inside agents' threads replaced by one row for the agent. */
export function joinRows(claude: AgentRow[], threads: AgentRow[], spawned: Spawned) {
  const inside = new Map<string | undefined, string>();
  const others = claude.filter((r) => {
    const agent = Object.values(spawned).find((s) => isThreadsOwn(r, s));
    if (agent) inside.set(agent.id, r.sessionId);
    return !agent;
  });
  return [...others, ...threads.map((t) => ({ ...t, claudeSession: inside.get(t.sessionId) }))];
}

/** Every session, Remy's agents in T3 included. */
export async function listAgents(all = false): Promise<AgentRow[]> {
  const spawned = readJson<Spawned>(PATHS.spawned, {});
  const [claude, threads, remote] = await Promise.all([
    listClaudeSessions(all),
    threadRows(spawned),
    remoteRows(spawned),
  ]);
  return joinRows(claude, [...threads, ...remote], spawned);
}
