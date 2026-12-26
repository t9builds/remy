import { expect, test } from "bun:test";
import type { T3 } from "../t3/cli";
import type { CallTool } from "../t3/mcp";
import { type AgentRow, joinRows, remoteRows, threadRows } from "./agents";
import type { Spawned } from "./spawned";

const agent = (over: Partial<Spawned[string]> = {}): Spawned[string] => ({
  id: "mcp:1",
  repo: "/r",
  task: "t",
  startedAt: 1,
  t3: { title: "basil · r-fix", link: "https://t3/1", cwd: "/t3/w" },
  ...over,
});
const thread = (threadId: string, status: string) => ({ threadId, title: "x", link: `https://t3/${threadId}`, status });

const t3 =
  (list: unknown[], error: string | null = null): T3 =>
  async (args) => ({
    ok: true,
    out: JSON.stringify(args[1] === "list" ? list : { thread: {}, error }),
    err: "",
  });

test("an agent in T3 is a row under its thread's id; without any, T3 isn't asked", async () => {
  const rows = await threadRows({ basil: agent() }, t3([thread("mcp:1", "running"), thread("mcp:2", "running")]));
  expect(rows).toEqual([
    {
      sessionId: "mcp:1",
      name: "basil",
      kind: "t3",
      status: "busy",
      cwd: "/t3/w",
      startedAt: 1,
      link: "https://t3/mcp:1",
      error: undefined,
    },
  ]);
  const never: T3 = () => Promise.reject(new Error("asked"));
  const merged = { at: 1, pr: "u", number: 1, cleanup: "" };
  const others = { sage: agent({ closed: 2 }), dill: agent({ merged }), thyme: agent({ t3: undefined }) };
  expect(await threadRows(others, never)).toEqual([]);
});

test("a failed agent says why; one whose thread is gone from T3 is gone", async () => {
  const [row] = await threadRows({ basil: agent() }, t3([thread("mcp:1", "failed")], "exited with code 143"));
  expect(row).toMatchObject({ status: "failed", error: "exited with code 143" });
  expect(await threadRows({ basil: agent() }, t3([]))).toEqual([]);
});

test("a T3 that doesn't answer leaves its agents unreachable, not ended", async () => {
  const down: T3 = async () => ({ ok: false, out: "", err: "Could not reach the T3 Code server" });
  expect(await threadRows({ basil: agent() }, down)).toMatchObject([
    { sessionId: "mcp:1", status: "unreachable", link: "https://t3/1" },
  ]);
});

test("Claude Code's own row of an agent in T3 is left out, by title and then by id; the user's threads stay", () => {
  const claude = (sessionId: string, name: string): AgentRow => ({
    sessionId,
    name,
    kind: "interactive",
    cwd: "/r",
    startedAt: 1,
  });
  const rows = [claude("a", "basil · r-fix"), claude("b", "renamed in T3"), claude("c", "my own thread")];
  const spawned = { basil: agent(), sage: agent({ id: "mcp:2", sessionId: "b", t3: { title: "sage · r" } }) };
  expect(joinRows(rows, [], spawned).map((r) => r.sessionId)).toEqual(["c"]);
  const row = { ...claude("mcp:1", "basil"), kind: "t3" };
  expect(joinRows(rows, [row], spawned)[1]).toMatchObject({ sessionId: "mcp:1", claudeSession: "a" });
});

test("an agent on another machine is a row with that machine and its branch there; one T3 can't reach stays", async () => {
  const machine = { id: "env-1", label: "Laptop" };
  const spawned = { basil: agent({ t3: { title: "b", link: "https://t3/1", machine } }), sage: agent({ id: "mcp:2" }) };
  const thread = { status: "running", settled: false, archived: false, branch: "fix", pendingRequestCount: 0 };
  const call: CallTool = async () => ({ thread, recentRuns: [], items: [] });
  const row = { sessionId: "mcp:1", name: "basil", kind: "t3", cwd: "/r", link: "https://t3/1", machine: "Laptop" };
  expect(await remoteRows(spawned, call)).toMatchObject([{ ...row, status: "busy", branch: "fix" }]);
  const asleep: CallTool = () => Promise.reject(new Error("no answer"));
  expect(await remoteRows(spawned, asleep)).toMatchObject([{ ...row, status: "unreachable" }]);
  expect(await threadRows({ basil: spawned.basil }, () => Promise.reject(new Error("asked")))).toEqual([]);
});
