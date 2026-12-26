import { expect, test } from "bun:test";
import { closeAndRecord, closedAsMerged, formatMerged, keepClosed, type ThreadWorld } from "./close";
import type { Spawned } from "./spawned";

const pr = {
  number: 7,
  url: "https://github.com/o/r/pull/7",
  title: "t",
  state: "MERGED",
  draft: false,
  review: "",
  ci: "pass" as const,
  failing: [],
};
const basil = { name: "basil", sessionId: "cc7d4336-1f91" };
const spawnedBasil = (): Spawned => ({
  basil: { id: "cc7d4336", repo: "/r", label: "r-fix", task: "t", startedAt: 1 },
});

test("closing removes the session and marks the spawn record merged", async () => {
  const spawned = spawnedBasil();
  const calls: string[] = [];
  const cleanup = await closeAndRecord(spawned, basil, pr, (cmd) => (calls.push(cmd.join(" ")), { ok: true, out: "" }));
  expect(calls).toEqual(["claude rm cc7d4336"]);
  expect(cleanup).toBe("session and worktree removed");
  expect(spawned.basil!.merged).toMatchObject({ number: 7, pr: pr.url, cleanup: "session and worktree removed" });
  expect(closedAsMerged(spawned, "cc7d4336-1f91")).toBeTrue();
  expect(closedAsMerged(spawned, "59833c56-7822")).toBeFalse();
  expect(formatMerged(spawned)).toContain("basil · r-fix · PR #7 merged");
});

test("when rm refuses, the session is stopped and its worktree kept", async () => {
  const spawned: Spawned = { sage: { repo: "/r", task: "t", startedAt: 1 } };
  const calls: string[] = [];
  const run = (cmd: string[]) => (
    calls.push(cmd.join(" ")), cmd[1] === "rm" ? { ok: false, out: "unpushed commits" } : { ok: true, out: "" }
  );
  const cleanup = await closeAndRecord(spawned, { name: "sage", sessionId: "59833c56-7822" }, pr, run);
  expect(calls).toEqual(["claude rm 59833c56-7822", "claude stop 59833c56-7822"]);
  expect(cleanup).toBe("stopped; worktree kept (unpushed commits)");
  // A record without an id gets the session's, so a later session named sage isn't hidden.
  expect(spawned.sage!.id).toBe("59833c56-7822");
});

test("closing without a merged PR leaves the spawn record alone", async () => {
  const spawned = spawnedBasil();
  await closeAndRecord(spawned, basil, undefined, () => ({ ok: true, out: "" }));
  expect(spawned.basil!.merged).toBeUndefined();
});

const inT3 = (): Spawned => ({
  basil: {
    id: "mcp:1",
    repo: "/r",
    label: "r-fix",
    task: "t",
    startedAt: 1,
    t3: { title: "basil · r-fix", cwd: "/t3/w" },
  },
});
const never = () => {
  throw new Error("claude was asked");
};
/** A T3 whose thread settles only once it was interrupted, when `running`. */
function threadWorld(o: { running?: boolean; pid?: boolean; clean?: boolean } = {}) {
  const did: string[] = [];
  let running = o.running;
  const w: ThreadWorld = {
    settleRemote: async (machine, id) => void did.push(`settle ${id} on ${machine.label}`),
    settle: async (id) => {
      if (running) throw new Error(`Thread ${id} is still running. Stop it before settling.`);
      did.push(`settle ${id}`);
    },
    interrupt: async () => {
      did.push("interrupt");
      running = false;
      return o.pid !== false;
    },
    removeWorktree: async (...a) => (did.push(`remove ${a.join(" ")}`), o.clean !== false),
    sleep: async () => {},
  };
  return { did, w };
}

test("closing an agent in T3 settles its thread and removes its worktree", async () => {
  const spawned = inT3();
  const { did, w } = threadWorld();
  const cleanup = await closeAndRecord(spawned, { name: "basil", sessionId: "mcp:1" }, pr, never, w);
  expect(did).toEqual(["settle mcp:1", "remove /r /t3/w worktree-r-fix"]);
  expect(cleanup).toBe("thread settled in T3, worktree removed");
  expect(spawned.basil!.closed).toBeNumber();
  expect(closedAsMerged(spawned, "mcp:1")).toBeTrue();
});

test("closing one on a linked machine settles it there and leaves its worktree to that machine", async () => {
  const spawned = inT3();
  spawned.basil!.t3 = { title: "basil · r-fix", machine: { id: "env-1", label: "Laptop" } };
  const { did, w } = threadWorld({ running: true });
  const cleanup = await closeAndRecord(spawned, { name: "basil", sessionId: "mcp:1" }, pr, never, w);
  expect(did).toEqual(["settle mcp:1 on Laptop"]);
  expect(cleanup).toBe("thread settled in T3 on Laptop");
  expect(spawned.basil!.closed).toBeNumber();
});

test("a running one is interrupted first; one that can't be stays open and on the list", async () => {
  const { did, w } = threadWorld({ running: true, clean: false });
  const s = { name: "basil", sessionId: "mcp:1" };
  expect(await closeAndRecord(inT3(), s, undefined, never, w)).toStartWith("stopped; worktree kept");
  expect(did.slice(0, 2)).toEqual(["interrupt", "settle mcp:1"]);
  const stuck = inT3();
  const cleanup = await closeAndRecord(stuck, s, undefined, never, threadWorld({ running: true, pid: false }).w);
  expect(cleanup).toBe("not removed (Thread mcp:1 is still running. Stop it before settling.)");
  expect(stuck.basil!.closed).toBeUndefined();
});

test("what closing recorded goes into the records as they are now, not over them", () => {
  const closed = inT3();
  closed.basil!.closed = 5;
  const now: Spawned = { ...inT3(), sage: { repo: "/r", task: "new", startedAt: 9 } };
  keepClosed(now, closed, { name: "basil", sessionId: "mcp:1" });
  expect(now.basil!.closed).toBe(5);
  expect(now.sage).toBeDefined();
  // The name went to another agent meanwhile.
  const reused: Spawned = { basil: { id: "mcp:2", repo: "/r", task: "new", startedAt: 9 } };
  keepClosed(reused, closed, { name: "basil", sessionId: "mcp:1" });
  expect(reused.basil!.closed).toBeUndefined();
});
