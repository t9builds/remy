import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tailLines } from "./tail";

const EVERY_MS = 5;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

/** A followed events.jsonl that starts with `before`, and the lines passed on so far. */
function follow(before: string) {
  const dir = mkdtempSync(join(tmpdir(), "remy-tail-"));
  const path = join(dir, "events.jsonl");
  writeFileSync(path, before);
  const seen: string[] = [];
  const timer = tailLines(path, (l) => void seen.push(l), EVERY_MS);
  cleanups.push(() => {
    clearInterval(timer);
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, path, seen };
}
const polls = () => Bun.sleep(EVERY_MS * 10);

test("passes on lines appended from now on, each once it is complete", async () => {
  const { path, seen } = follow("old\n");
  appendFileSync(path, "a\nhal");
  await polls();
  expect(seen).toEqual(["a"]);
  appendFileSync(path, "f\n");
  await polls();
  expect(seen).toEqual(["a", "half"]);
});

test("after the hooks rotate the file, only the event that is new is passed on", async () => {
  const old = (n: number) => JSON.stringify({ ts: n, event: "Stop", session_id: "s", last: "x".repeat(1500) });
  const before = `${Array.from({ length: 7200 }, (_, n) => old(n)).join("\n")}\n`; // past the size events.ts rotates at
  const { dir, path, seen } = follow(before);
  const append = (ts: number) =>
    Bun.spawn(
      ["bun", "-e", `require("./src/sessions/events").appendEvent({ ts: ${ts}, event: "Stop", session_id: "s" })`],
      { env: { ...process.env, REMY_DIR: dir } },
    ).exited;
  await append(9001);
  expect(statSync(path).size).toBeLessThan(before.length); // it did rotate
  await polls();
  await append(9002);
  await polls();
  expect(seen.map((l) => JSON.parse(l).ts)).toEqual([9001, 9002]);
});

test("a file that was replaced is read from its start", async () => {
  const { path, seen } = follow("one\ntwo\nthree\n");
  writeFileSync(path, "new\n");
  await polls();
  expect(seen).toEqual(["new"]);
});
