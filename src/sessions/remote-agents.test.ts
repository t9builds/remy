import { expect, test } from "bun:test";
import type { RemoteThread } from "../t3/remote-threads";
import type { RemyEvent } from "./events";
import { createRemoteAgents, type RemoteWorld } from "./remote-agents";
import type { Spawned } from "./spawned";

const machine = { id: "env-1", label: "Laptop" };

/** One agent on a linked machine, as T3 shows it in turn (`t`), and everything Remy did about it. */
function world(o: { role?: string; result?: unknown } = {}) {
  const spawned: Spawned = {
    basil: { id: "mcp:1", repo: "/r", task: "t", startedAt: 1, role: o.role, t3: { title: "b", machine, run: "r1" } },
    here: { id: "mcp:2", repo: "/r", task: "t", startedAt: 1, t3: { title: "h" } },
  };
  const events: RemyEvent[] = [];
  const verdicts: unknown[] = [];
  const answered: unknown[] = [];
  const state = { t: { status: "busy" } as RemoteThread | undefined, result: o.result, looks: 0, now: 1 };
  let reply!: (answers?: Record<string, string>) => void;
  const w: RemoteWorld = {
    spawned: () => spawned,
    record: (_, change) => void Object.assign(spawned.basil!.t3!, change),
    append: (e) => void events.push(e),
    now: () => state.now,
    read: async () => (state.looks++, state.t),
    questions: async () => [{ id: "q-id", question: "Which?", options: [{ label: "A" }] }],
    answer: async (_m, _id, request, answers) => void answered.push([request, answers]),
    result: async () => state.result,
  };
  const look = createRemoteAgents(
    {
      ask: () => new Promise((resolve) => (reply = (answers) => resolve({ answers }))),
      reported: async (a, v) => void verdicts.push([a.name, v]),
      log: () => {},
    },
    w,
  );
  const said = () => events.map((e) => [e.event, e.last ?? e.message ?? e.type]);
  return { spawned, state, look, said, events, verdicts, answered, reply: (a?: Record<string, string>) => reply(a) };
}

test("a finished turn is told once, as the Stop hook would, and only for agents on other machines", async () => {
  const x = world();
  await x.look();
  expect(x.said()).toEqual([]);
  x.state.t = { status: "idle", turn: { id: "r1", last: "Done." } };
  await x.look();
  await x.look();
  expect(x.events).toMatchObject([{ event: "Stop", session_id: "mcp:1", cwd: "/r", last: "Done." }]);
  x.state.t = { status: "idle", turn: { id: "r2", last: "Again." } };
  await x.look();
  expect(x.said()).toEqual([
    ["Stop", "Done."],
    ["Stop", "Again."],
  ]);
  expect(x.state.looks).toBe(4);
});

test("a question is asked in chat, and the answer goes back under the question's id", async () => {
  const x = world();
  x.state.t = { status: "waiting", question: "req-1" };
  await x.look();
  await x.look();
  expect(x.said()).toEqual([["PermissionRequest", "Which?"]]);
  x.reply({ "Which?": "A" });
  await Bun.sleep(1);
  expect(x.answered).toEqual([["req-1", { "q-id": "A" }]]);
});

test("a question answered in T3 closes the one in chat", async () => {
  const x = world();
  x.state.t = { status: "waiting", question: "req-1" };
  await x.look();
  x.state.t = { status: "busy" };
  await x.look();
  expect(x.said().at(-1)).toEqual(["PostToolUse", "AskUserQuestion"]);
  x.reply(undefined);
  await Bun.sleep(1);
  expect(x.answered).toEqual([]);
});

test("a permission prompt is told as one, once", async () => {
  const x = world();
  x.state.t = { status: "waiting" };
  await x.look();
  await x.look();
  expect(x.events).toMatchObject([{ event: "Notification", type: "permission_prompt" }]);
});

test("a step agent's verdict is taken once, also when it comes after the turn's end", async () => {
  const x = world({ role: "factory" });
  x.state.t = { status: "idle", turn: { id: "r1", last: "Looks fine." } };
  await x.look();
  expect(x.verdicts).toEqual([]);
  x.state.result = { verdict: "pass", summary: "ok" };
  await x.look();
  await x.look();
  expect(x.verdicts).toEqual([["basil", { verdict: "pass", summary: "ok", late: false }]]);
});

test("a verdict given while the machine was out of reach is late: the PR may have moved on", async () => {
  const x = world({ role: "factory", result: { verdict: "pass", summary: "ok" } });
  await x.look();
  x.state.now += 3_600_000;
  x.state.t = { status: "idle" };
  await x.look();
  expect(x.verdicts).toMatchObject([["basil", { late: true }]]);
});

test("a look asked for while one runs looks again: what the first one read may be old by now", async () => {
  const x = world({ role: "factory", result: { verdict: "pass", summary: "ok" } });
  const first = x.look().then(() => {
    expect(x.verdicts).toEqual([]);
    x.state.t = { status: "idle" };
  });
  await Promise.all([first, x.look()]);
  expect(x.verdicts).toHaveLength(1);
});

test("closed agents are left alone", async () => {
  const x = world();
  x.spawned.basil!.closed = 1;
  await x.look();
  expect(x.state.looks).toBe(0);
});
