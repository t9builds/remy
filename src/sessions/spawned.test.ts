import { expect, test } from "bun:test";
import { noteSession, routedFolder, type Spawned, threadAgent } from "./spawned";

const spawned = (): Spawned => ({ basil: { id: "cc7d4336", repo: "/r", label: "r-fix", task: "t", startedAt: 1 } });

test("a spawned agent keeps its full session id and transcript from its first hook event", () => {
  const s = spawned();
  expect(noteSession(s, "cc7d4336-1f91", "/t/cc7d4336-1f91.jsonl")).toBeTrue();
  expect(s.basil).toMatchObject({ sessionId: "cc7d4336-1f91", transcript: "/t/cc7d4336-1f91.jsonl" });
  // Nothing new: no write.
  expect(noteSession(s, "cc7d4336-1f91", "/t/cc7d4336-1f91.jsonl")).toBeFalse();
  expect(noteSession(s, "cc7d4336-1f91")).toBeFalse();
});

test("an event without a transcript path still records the session id, and a later one adds the path", () => {
  const s = spawned();
  expect(noteSession(s, "cc7d4336-1f91")).toBeTrue();
  expect(s.basil!.transcript).toBeUndefined();
  expect(noteSession(s, "cc7d4336-1f91", "/t/x.jsonl")).toBeTrue();
  expect(s.basil!.transcript).toBe("/t/x.jsonl");
});

test("a session Remy didn't spawn changes nothing", () => {
  const s = spawned();
  expect(noteSession(s, "59833c56-7822", "/t/y.jsonl")).toBeFalse();
  expect(s).toEqual(spawned());
});

const inT3 = (): Spawned => ({
  basil: { id: "mcp:1", repo: "/repos/api", task: "t", startedAt: 1, t3: { title: "basil · api", cwd: "/t3/api/w" } },
});

test("an agent in T3 keeps Claude Code's id and transcript under its thread's id, and new ones after a /clear", () => {
  const s = inT3();
  expect(noteSession(s, "mcp:1", "/t/a.jsonl", "a")).toBeTrue();
  expect(noteSession(s, "mcp:1", "/t/a.jsonl", "a")).toBeFalse();
  expect(s.basil).toMatchObject({ id: "mcp:1", sessionId: "a", transcript: "/t/a.jsonl" });
  expect(noteSession(s, "mcp:1", "/t/b.jsonl", "b")).toBeTrue();
  expect(s.basil).toMatchObject({ sessionId: "b", transcript: "/t/b.jsonl" });
});

test("only a thread Remy started an agent in is an agent's", () => {
  expect(threadAgent(inT3(), "mcp:1")?.repo).toBe("/repos/api");
  expect(threadAgent(inT3(), "mcp:2")).toBeUndefined();
  expect(threadAgent(spawned(), "cc7d4336")).toBeUndefined();
  expect(threadAgent(inT3(), undefined)).toBeUndefined();
});

test("a session in a worktree T3 made is routed by the agent's repo", () => {
  expect(routedFolder(inT3(), "/t3/api/w/src")).toBe("/repos/api");
  expect(routedFolder(inT3(), "/t3/api/w2")).toBe("/t3/api/w2");
  expect(routedFolder(inT3(), undefined)).toBeUndefined();
});
