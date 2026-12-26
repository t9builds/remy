import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemyEvent } from "../sessions/events";
import type { Spawned } from "../sessions/spawned";
import { questionOf } from "../sessions/waiting-list";

/** The event `remy hook` stores for `input`, if any, when Remy knows the agents in `spawned`. */
function hook(input: Record<string, unknown>, spawned: Spawned = {}, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "remy-hook-"));
  writeFileSync(join(dir, "spawned.json"), JSON.stringify(spawned));
  Bun.spawnSync(["bun", "src/cli.ts", "hook"], {
    env: { ...process.env, T3CODE_THREAD_ID: "", ...env, REMY_DIR: dir, REMY_ROLE: "" },
    stdin: Buffer.from(JSON.stringify({ hook_event_name: "Stop", session_id: "s1", ...input })),
  });
  const file = join(dir, "events.jsonl");
  const ev: RemyEvent | undefined = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  rmSync(dir, { recursive: true, force: true });
  return ev;
}

/** What `remy hook` stores for a turn that ended with `last`. */
const stored = (last: string) => hook({ last_assistant_message: last })!.last!;

test("a long last message keeps its start and its closing question, within a bound", () => {
  const last = `PR #7 is open.\n${"What I changed, at length.\n".repeat(1000)}Next: it is ready.\nMerge it?`;
  const kept = stored(last);
  expect(questionOf(kept)).toBe("Merge it?");
  expect(kept).toStartWith("PR #7 is open.\n");
  expect(kept).toEndWith("Next: it is ready.\nMerge it?");
  expect(kept.length).toBeLessThan(5000);
});

test("a message within the bound is stored whole", () => {
  const last = `${"x".repeat(4000)}\nMerge it?`;
  expect(stored(last)).toBe(last);
});

test("a session in an agent's T3 thread reports as the agent, and doesn't end with its process", () => {
  const t3 = { title: "basil · api" };
  const spawned: Spawned = { basil: { id: "mcp:1", sessionId: "s1", repo: "/r", task: "t", startedAt: 1, t3 } };
  const env = { T3CODE_THREAD_ID: "mcp:1" };
  expect(hook({}, spawned, env)).toMatchObject({ session_id: "mcp:1", claude_session: "s1" });
  expect(hook({ hook_event_name: "SessionEnd" }, spawned, env)).toBeUndefined();
  // A `claude -p` the agent ran has the thread's id in its environment too, but isn't the agent.
  expect(hook({ session_id: "nested" }, spawned, env)!.session_id).toBe("nested");
  // The user's own thread, and a session outside T3, stay what they are.
  expect(hook({}, spawned, { T3CODE_THREAD_ID: "mcp:2" })!.session_id).toBe("s1");
  expect(hook({ hook_event_name: "SessionEnd" }, spawned)!.session_id).toBe("s1");
});
