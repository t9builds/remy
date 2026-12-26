import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJsonl } from "./json-file";

test("readJsonl keeps the good lines around a corrupt and a blank one; a missing file is empty", () => {
  const dir = mkdtempSync(join(tmpdir(), "remy-json-"));
  try {
    const path = join(dir, "events.jsonl");
    expect(readJsonl(path)).toEqual([]);
    writeFileSync(path, '{"n":1}\n{"n":\n\n{"n":2}\n');
    expect(readJsonl<{ n: number }>(path)).toEqual([{ n: 1 }, { n: 2 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
