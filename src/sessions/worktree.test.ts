import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasBranch, removeWorktree, worktreeBase } from "./git";

let dir: string;
let repo: string;
const git = (cwd: string, ...args: string[]) => {
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const r = Bun.spawnSync(["git", ...id, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};
const worktree = (name: string) => {
  const path = join(dir, name);
  git(repo, "worktree", "add", "-q", "-b", name, path, "origin/main");
  return path;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "remy-worktree-"));
  repo = join(dir, "repo");
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "init", "-q", "-b", "main", "repo");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  git(repo, "remote", "add", "origin", join(dir, "origin.git"));
  git(repo, "push", "-q", "-u", "origin", "main");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a worktree starts from the origin's default branch, or from this commit when that isn't known", async () => {
  expect(await worktreeBase(repo)).toBe("HEAD");
  git(repo, "remote", "set-head", "origin", "main");
  expect(await worktreeBase(repo)).toBe("origin/main");
});

test("a worktree with nothing left in it goes, with its branch", async () => {
  const path = worktree("done");
  expect(await removeWorktree(repo, path, "done")).toBeTrue();
  expect(existsSync(path)).toBeFalse();
  expect(hasBranch(repo, "done")).toBeFalse();
});

test("uncommitted and unpushed work keeps the worktree and its branch", async () => {
  const dirty = worktree("dirty");
  writeFileSync(join(dirty, "new.txt"), "x");
  expect(await removeWorktree(repo, dirty, "dirty")).toBeFalse();
  const ahead = worktree("ahead");
  git(ahead, "commit", "-q", "--allow-empty", "-m", "work");
  expect(await removeWorktree(repo, ahead, "ahead")).toBeFalse();
  expect([dirty, ahead].map((p) => existsSync(p))).toEqual([true, true]);
  // Removed by hand: the branch still holds the only copy of the commit.
  rmSync(ahead, { recursive: true });
  expect(await removeWorktree(repo, ahead, "ahead")).toBeTrue();
  expect(hasBranch(repo, "ahead")).toBeTrue();
});
