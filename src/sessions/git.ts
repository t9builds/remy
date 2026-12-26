/** What git and gh say about a session's checkout: its repo, branch and PR. */
import { existsSync } from "node:fs";
import type { Pr } from "../sdk/extension";
import { ciOf } from "../shared/ci";
import { run } from "./run";

const GITHUB_REMOTE = /github\.com[:/](.+?)(\.git)?$/;
const repoCache = new Map<string, string | undefined>();

/** "owner/name" of the GitHub origin of the checkout at `cwd`, cached per folder. */
export function githubRepoOf(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  if (!repoCache.has(cwd)) {
    let origin: string | undefined;
    try {
      const r = Bun.spawnSync(["git", "remote", "get-url", "origin"], { cwd, stdout: "pipe", stderr: "ignore" });
      origin = r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
    } catch {
      // The folder is gone (a removed worktree): no repo, and the rest of the look at the sessions goes on.
      return undefined;
    }
    repoCache.set(cwd, origin?.match(GITHUB_REMOTE)?.[1]);
  }
  return repoCache.get(cwd);
}

export async function gitInfo(cwd: string) {
  const branch = await run(["git", "branch", "--show-current"], cwd);
  if (branch === undefined) return {};
  const top = await run(["git", "rev-parse", "--show-toplevel"], cwd);
  const remote = await run(["git", "remote", "get-url", "origin"], cwd);
  const repo = remote?.match(GITHUB_REMOTE)?.[1] ?? top?.split("/").pop();
  return { branch: branch || undefined, repo };
}

/** The branch `claude -w <label>` makes for its worktree, and Remy for one in T3. */
export const worktreeBranch = (label: string) => `worktree-${label}`;

/** Whether the checkout at `cwd` has a local branch `name`. */
export const hasBranch = (cwd: string, name: string) =>
  Bun.spawnSync(["git", "show-ref", "--verify", "--quiet", `refs/heads/${name}`], { cwd }).exitCode === 0;

const FETCH_TIMEOUT_MS = 30_000;

/** The origin's default branch, as `origin/main`. */
export const originHead = (cwd: string) => run(["git", "rev-parse", "--abbrev-ref", "origin/HEAD"], cwd);

/** What a new worktree starts from, as with `claude -w`: the origin's default branch as it is now, else this commit. */
export async function worktreeBase(cwd: string) {
  const head = await originHead(cwd);
  if (!head) return "HEAD";
  // Offline, the last fetched state will do.
  await run(["git", "fetch", "origin", head.replace(/^origin\//, "")], cwd, FETCH_TIMEOUT_MS);
  return head;
}

/** Whether every commit of `ref` is on a remote. */
const allPushed = async (cwd: string, ref: string) =>
  (await run(["git", "log", "-1", "--format=%h", ref, "--not", "--remotes"], cwd)) === "";

/**
 * Remove the worktree at `path` of the checkout `repo`, and the branch made for it, unless either has work that is
 * nowhere else: uncommitted changes or unpushed commits. Returns whether the worktree is gone.
 */
export async function removeWorktree(repo: string, path: string, branch: string) {
  if (existsSync(path)) {
    if ((await run(["git", "status", "--porcelain"], path)) !== "" || !(await allPushed(path, "HEAD"))) return false;
    if ((await run(["git", "worktree", "remove", path], repo)) === undefined) return false;
  }
  if (await allPushed(repo, branch)) await run(["git", "branch", "-D", branch], repo);
  return true;
}

export async function prInfo(cwd: string, branch: string): Promise<Pr | undefined> {
  const out = await run(
    [
      "gh",
      "pr",
      "view",
      branch,
      "--json",
      "number,url,title,state,isDraft,reviewDecision,statusCheckRollup,headRefOid",
    ],
    cwd,
  );
  if (!out) return undefined;
  const j = JSON.parse(out);
  return {
    number: j.number,
    url: j.url,
    title: j.title,
    state: j.state,
    draft: !!j.isDraft,
    review: j.reviewDecision ?? "",
    ...ciOf(j.statusCheckRollup),
    head: j.headRefOid,
  };
}
