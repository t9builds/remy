/**
 * Following the agents on other machines. The hooks of a session there write to that machine's files, so nothing
 * tells this daemon that a turn ended or a picker opened: it asks T3 every few seconds, and writes the events those
 * hooks would have written here. From there on such an agent is like any other. A factory step's verdict comes the
 * same way, as the result of the agent's first turn (ADR-0026).
 */
import type { Events } from "../sdk/extension";
import { readJson, writeJson } from "../shared/json-file";
import { PATHS } from "../shared/paths";
import type { Machine } from "../t3/machines";
import {
  answerQuestions,
  type Question,
  type RemoteThread,
  readQuestions,
  readRemoteThread,
  threadResult,
} from "../t3/remote-threads";
import { appendEvent, type RemyEvent, trimLast } from "./events";
import { type Spawned, threadAgent } from "./spawned";

/** What the daemon does with what it hears. */
export type RemoteAgentsDeps = {
  /** Ask the user in chat; resolves with their answers by question, or with none once nobody waits for them. */
  ask(a: { sessionId: string; cwd: string; questions: Question[] }): Promise<{ answers?: Record<string, string> }>;
  reported(agent: Agent, verdict: Verdict): Promise<void>;
  log(...a: unknown[]): void;
};

/** What the follower reaches T3 and Remy's files through; tests fake it. */
export type RemoteWorld = {
  spawned(): Spawned;
  /** Change the record of the agent `id`, as it is on disk now. */
  record(id: string, change: Partial<Agent["t3"]>): void;
  append(e: RemyEvent): void;
  read(machine: Machine, id: string): Promise<RemoteThread | undefined>;
  questions(machine: Machine, id: string, request: string): Promise<Question[]>;
  now(): number;
  answer(machine: Machine, id: string, request: string, answers: Record<string, string>): Promise<void>;
  result(machine: Machine, id: string, run: string): Promise<unknown>;
};

const realWorld: RemoteWorld = {
  spawned: () => readJson<Spawned>(PATHS.spawned, {}),
  record: (id, change) => {
    const spawned = readJson<Spawned>(PATHS.spawned, {});
    const agent = threadAgent(spawned, id);
    if (!agent?.t3) return;
    Object.assign(agent.t3, change);
    writeJson(PATHS.spawned, spawned);
  },
  append: appendEvent,
  now: () => Date.now(),
  read: (machine, id) => readRemoteThread(machine, id),
  questions: (machine, id, request) => readQuestions(machine, id, request),
  answer: (machine, id, request, answers) => answerQuestions(machine, id, request, answers),
  result: (machine, id, run) => threadResult(machine, id, run),
};

/** What a step agent hands in; T3 checked it against the schema the agent was started with (spawn.ts). */
type Verdict = Pick<Events["session.reported"], "verdict" | "summary" | "forReporter" | "late">;
/** An agent last seen working this long ago has finished at some time nobody noticed. */
const LATE_MS = 60_000;

type Agent = Spawned[string] & {
  name: string;
  id: string;
  t3: { machine: Machine } & NonNullable<Spawned[string]["t3"]>;
};

const openAgents = (spawned: Spawned) =>
  Object.entries(spawned)
    .filter(([, s]) => s.t3?.machine && s.id && !s.closed && !s.merged)
    .map(([name, s]) => ({ ...s, name }) as Agent);

export function createRemoteAgents(deps: RemoteAgentsDeps, w: RemoteWorld = realWorld) {
  /** What each agent waits on, as last told: a picker's request, or `permission`. */
  const waiting = new Map<string, string>();
  /** When each agent was last seen working. */
  const worked = new Map<string, number>();

  const event = (a: Agent, event: string, more: Partial<RemyEvent>) =>
    w.append({ ts: w.now(), event, session_id: a.id, cwd: a.repo, ...more });

  async function relay(a: Agent, request: string) {
    const { machine } = a.t3;
    const questions = await w.questions(machine, a.id, request);
    event(a, "PermissionRequest", {
      type: "AskUserQuestion",
      message: questions.map((q) => q.question).join(" · "),
    });
    const { answers } = await deps.ask({ sessionId: a.id, cwd: a.repo, questions });
    if (!answers) return;
    const byId = questions.flatMap((q) => (answers[q.question] ? [[q.id, answers[q.question]!]] : []));
    await w.answer(machine, a.id, request, Object.fromEntries(byId));
  }

  /** Tell what the agent began or stopped waiting on. */
  function noteWaiting(a: Agent, t: RemoteThread) {
    const now = t.question ?? (t.status === "waiting" ? "permission" : undefined);
    const before = waiting.get(a.id);
    if (now === before) return;
    // Settles the picker in chat when it was answered in T3.
    if (before && before !== "permission") event(a, "PostToolUse", { type: "AskUserQuestion" });
    if (!now) return void waiting.delete(a.id);
    waiting.set(a.id, now);
    if (now === "permission")
      return event(a, "Notification", { type: "permission_prompt", message: "wants a permission; answer it in T3" });
    relay(a, now).catch((e) => {
      // Asked again on the next look.
      if (waiting.get(a.id) === now) waiting.delete(a.id);
      deps.log("remote picker failed", a.name, e?.message ?? e);
    });
  }

  async function takeVerdict(a: Agent) {
    if (!a.role || !a.t3.run || a.t3.reported) return;
    const verdict = (await w.result(a.t3.machine, a.id, a.t3.run)) as Verdict | undefined;
    if (!verdict) return;
    const late = w.now() - (worked.get(a.id) ?? a.startedAt) > LATE_MS;
    await deps.reported(a, { ...verdict, late });
    w.record(a.id, { reported: true });
  }

  async function lookAt(a: Agent) {
    const t = await w.read(a.t3.machine, a.id);
    if (!t) return;
    noteWaiting(a, t);
    if (t.status === "busy" || t.status === "waiting") return void worked.set(a.id, w.now());
    await takeVerdict(a);
    if (!t.turn || t.turn.id === a.t3.toldTurn) return;
    event(a, "Stop", { last: trimLast(t.turn.last) });
    w.record(a.id, { toldTurn: t.turn.id });
  }

  /** Agents whose last look failed. A machine may sleep all night, so only the first failure is logged. */
  const silent = new Set<string>();

  async function tryLook(a: Agent) {
    try {
      await lookAt(a);
      silent.delete(a.id);
    } catch (e: any) {
      if (!silent.has(a.id)) deps.log("remote look", a.name, e?.message ?? e);
      silent.add(a.id);
    }
  }

  async function lookOnce() {
    await Promise.all(openAgents(w.spawned()).map(tryLook));
  }

  let last = Promise.resolve();
  /** Look at every agent on another machine once, after any look still running: that one may have missed the newest. */
  return function look() {
    last = last.then(lookOnce);
    return last;
  };
}
