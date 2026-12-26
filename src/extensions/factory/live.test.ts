/** What live.ts makes of gh's answers, with a fake `gh` on the PATH. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrDetail } from "./pipeline";

let bin: string;
beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), "remy-gh-"));
});
afterEach(() => rmSync(bin, { recursive: true }));

/**
 * `prDetail` of a PR into `release/1.x#2`. The fake `gh api` notes its arguments and runs `api`. In a process of its
 * own, since Bun looks commands up on the PATH it started with.
 */
async function detailOf(mergeable: string, api: string): Promise<PrDetail> {
  const pr = { state: "OPEN", headRefOid: "aaa", baseRefName: "release/1.x#2", baseRefOid: "old", mergeable };
  writeFileSync(join(bin, "pr.json"), JSON.stringify(pr));
  const script = `#!/bin/sh\nif [ "$1" = pr ]; then cat "${bin}/pr.json"; else echo "$*" > "${bin}/api"; ${api}; fi\n`;
  writeFileSync(join(bin, "gh"), script);
  chmodSync(join(bin, "gh"), 0o755);
  const code = `import { prDetail } from ${JSON.stringify(join(import.meta.dir, "live.ts"))};
    console.log(JSON.stringify(await prDetail("https://github.com/acme-corp/api/pull/7")));`;
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const p = Bun.spawn([process.execPath, "-e", code], { env, stdout: "pipe", stderr: "inherit" });
  return JSON.parse(await new Response(p.stdout).text());
}

test("a conflicting PR gets the base branch's tip now, not GitHub's baseRefOid", async () => {
  expect((await detailOf("CONFLICTING", "echo tip")).baseHead).toBe("tip");
  expect(readFileSync(join(bin, "api"), "utf8")).toContain("repos/acme-corp/api/git/ref/heads/release/1.x%232 ");
});

test("a tip that can't be read is unknown", async () => {
  const d = await detailOf("CONFLICTING", "echo '{}'; exit 1");
  expect(d.head).toBe("aaa");
  expect(d.baseHead).toBeUndefined();
});

test("a PR that merges cleanly costs no look at its base", async () => {
  expect((await detailOf("MERGEABLE", "echo tip")).baseHead).toBeUndefined();
  expect(existsSync(join(bin, "api"))).toBe(false);
});
