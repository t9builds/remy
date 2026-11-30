import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// `remy status` runs as its own process with its own REMY_DIR, and a stand-in `claude` that lists one agent.
test("remy status --json shows the model and effort a spawned agent runs on", async () => {
  const dir = mkdtempSync(join(tmpdir(), "remy-status-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  mkdirSync(join(dir, "home"));
  const row = { sessionId: "cc7d4336-full", name: "basil", kind: "background", status: "busy", cwd: dir, startedAt: 1 };
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho '${JSON.stringify([row])}'\n`);
  chmodSync(join(bin, "claude"), 0o755);
  const spawned = { id: "cc7d4336", task: "verify-dev for o/r#7", repo: dir, startedAt: 1, role: "factory" };
  writeFileSync(
    join(dir, "home", "spawned.json"),
    JSON.stringify({ basil: { ...spawned, model: "opus", effort: "medium" } }),
  );
  const p = Bun.spawn(["bun", join(import.meta.dir, "..", "..", "cli.ts"), "status", "basil", "--json"], {
    env: { ...process.env, REMY_DIR: join(dir, "home"), PATH: `${bin}:${process.env.PATH}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await p.exited).toBe(0);
  expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({
    name: "basil",
    role: "factory",
    model: "opus",
    effort: "medium",
  });
});
