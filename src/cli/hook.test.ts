import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemyEvent } from "../sessions/events";
import { questionOf } from "../sessions/waiting-list";

/** What `remy hook` stores for a turn that ended with `last`. */
function stored(last: string): string {
  const dir = mkdtempSync(join(tmpdir(), "remy-hook-"));
  Bun.spawnSync(["bun", "src/cli.ts", "hook"], {
    env: { ...process.env, REMY_DIR: dir, REMY_ROLE: "" },
    stdin: Buffer.from(JSON.stringify({ hook_event_name: "Stop", session_id: "s1", last_assistant_message: last })),
  });
  const ev: RemyEvent = JSON.parse(readFileSync(join(dir, "events.jsonl"), "utf8"));
  rmSync(dir, { recursive: true, force: true });
  return ev.last!;
}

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
