/**
 * The real world for pipeline.ts and auto-pickup.ts: gh for PRs and merges, Cloud Build or a shell command for deploys,
 * the reports file.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Environment } from "../../sdk/factory";
import { ciOf } from "../../shared/ci";
import { ensureDir, readJson } from "../../shared/json-file";
import { PATHS } from "../../shared/paths";
import type { OpenPr, PickupWorld } from "./auto-pickup";
import { type Build, mergeability, type PrDetail, type Report } from "./pipeline";

const GITHUB_ORIGIN = /github\.com[:/](.+?)(\.git)?$/;

/**
 * `out` is stdout, which JSON is read from; `err` is stderr, where gh and gcloud say what went wrong. `timeout` (ms)
 * kills a command that hangs.
 */
async function run(cmd: string[], cwd?: string, timeout?: number) {
  const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe", timeout });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { ok: code === 0, out: out.trim(), err: err.trim() };
}

export async function prDetail(url: string): Promise<PrDetail | undefined> {
  const r = await run([
    "gh",
    "pr",
    "view",
    url,
    "--json",
    "state,isDraft,reviewDecision,statusCheckRollup,headRefOid,additions,deletions,files,changedFiles,mergeCommit,baseRefName,mergeable,mergeStateStatus",
  ]);
  if (!r.ok) return undefined;
  const j = JSON.parse(r.out);
  const files: string[] = (j.files ?? []).map((f: { path: string }) => f.path);
  const { ci, failing } = ciOf(j.statusCheckRollup);
  const d: PrDetail = {
    state: j.state,
    draft: !!j.isDraft,
    review: j.reviewDecision ?? "",
    ci,
    failing,
    head: j.headRefOid,
    lines: (j.additions ?? 0) + (j.deletions ?? 0),
    files,
    allFiles: files.length >= (j.changedFiles ?? 0),
    mergeSha: j.mergeCommit?.oid,
    base: j.baseRefName,
    mergeable: j.mergeable,
    mergeState: j.mergeStateStatus,
  };
  if (mergeability(d) === "conflict") d.baseHead = await branchTip(url, j.baseRefName);
  return d;
}

/**
 * The commit a branch of the PR's repo is at now. Not the PR's `baseRefOid`: GitHub leaves that at an older commit while
 * the base moves on.
 */
async function branchTip(prUrl: string, branch: string): Promise<string | undefined> {
  const { hostname, pathname } = new URL(prUrl);
  const [, owner, repo] = pathname.split("/");
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const path = `repos/${owner}/${repo}/git/ref/heads/${ref}`;
  const r = await run(["gh", "api", "--hostname", hostname, path, "--jq", ".object.sha"]);
  return (r.ok && r.out) || undefined;
}

export async function mergePr(url: string, head: string, method: string) {
  const r = await run(["gh", "pr", "merge", url, `--${method}`, "--match-head-commit", head]);
  return { ok: r.ok, out: r.err || r.out };
}

const RUNNING = new Set(["QUEUED", "PENDING", "WORKING", "STATUS_UNKNOWN"]);

/** The Cloud Build state of a commit: any success wins, then one still running, then the newest failure. */
function buildOf(builds: { id: string; status: string; createTime?: string }[]): Build {
  const ok = builds.find((b) => b.status === "SUCCESS");
  if (ok) return { status: "success", id: ok.id };
  const running = builds.find((b) => RUNNING.has(b.status));
  if (running) return { status: "running", id: running.id };
  const failed = builds.sort((a, b) => (b.createTime ?? "").localeCompare(a.createTime ?? ""))[0];
  return failed ? { status: "failed", id: failed.id, detail: failed.status.toLowerCase() } : { status: "none" };
}

async function cloudBuild(sha: string, e: Environment): Promise<Build> {
  if (!e.project) return { status: "error", detail: "the environment has no Cloud Build project" };
  const filter = `substitutions.COMMIT_SHA="${sha}"${e.trigger ? ` AND buildTriggerId="${e.trigger}"` : ""}`;
  const cmd = [
    "gcloud",
    "builds",
    "list",
    "--project",
    e.project,
    "--filter",
    filter,
    "--format",
    "json(id,status,createTime)",
    "--limit",
    "10",
  ];
  if (e.region) cmd.push("--region", e.region);
  const r = await run(cmd);
  if (!r.ok)
    return { status: "error", detail: r.err.split("\n").find((l) => l.startsWith("ERROR")) ?? r.err.split("\n")[0] };
  return buildOf(JSON.parse(r.out || "[]"));
}

/** A command from factory.ts, with `{sha}` filled in, run by the shell in the repo's checkout. */
const shell = (command: string, sha: string, cwd: string) => run(["sh", "-c", command.replaceAll("{sha}", sha)], cwd);

/** Whether `sha` is deployed to the environment, by its detector. */
export async function deployed(sha: string, e: Environment, cwd: string): Promise<Build> {
  if (e.detector === "command") {
    if (!e.check) return { status: "error", detail: "the environment has no check command" };
    return (await shell(e.check, sha, cwd)).ok ? { status: "success" } : { status: "running" };
  }
  return cloudBuild(sha, e);
}

export async function deploy(sha: string, e: Environment, cwd: string) {
  const r = await shell(e.deploy!, sha, cwd);
  return { ok: r.ok, out: r.err || r.out };
}

/** The main checkout a worktree belongs to. */
export function repoRootOf(cwd: string) {
  try {
    const r = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd,
      stdout: "pipe",
      stderr: "ignore",
    });
    const common = r.exitCode === 0 ? r.stdout.toString().trim() : "";
    return common.endsWith("/.git") ? dirname(common) : cwd;
  } catch {
    return cwd; // the folder is gone
  }
}

export function readReports(): Report[] {
  try {
    return readFileSync(PATHS.reports, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as Report];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

export function appendReport(r: Omit<Report, "at">) {
  ensureDir();
  appendFileSync(PATHS.reports, `${JSON.stringify({ ...r, at: Date.now() })}\n`, { mode: 0o600 });
}

/** The PR's head commit now, which a report covers. */
export async function headOf(url: string) {
  const r = await run(["gh", "pr", "view", url, "--json", "headRefOid", "-q", ".headRefOid"]);
  return r.ok ? r.out : undefined;
}

const GH_TIMEOUT = 120_000;

/** The login `gh` is signed in as. */
async function ghLogin() {
  const r = await run(["gh", "api", "user", "--jq", ".login"], undefined, GH_TIMEOUT);
  if (!r.ok || !r.out) throw new Error(`gh api user: ${r.err.slice(0, 200) || "no login"}`);
  return r.out;
}

/** `author`'s open PRs in `repo` (owner/name), newest first, as `gh pr list` gives them. */
async function openPrs(repo: string, author: string): Promise<OpenPr[]> {
  const fields = "url,number,title,createdAt,isDraft,headRefName,headRefOid";
  const cmd = ["gh", "pr", "list", "-R", repo, "--author", author, "--state", "open", "--limit", "100"];
  const r = await run([...cmd, "--json", fields], undefined, GH_TIMEOUT);
  if (!r.ok) throw new Error(`gh pr list -R ${repo}: ${r.err.slice(0, 200)}`);
  return JSON.parse(r.out || "[]");
}

/** The GitHub owner/name of a checkout's origin, if it has one on github.com. */
function githubOf(root: string) {
  const r = Bun.spawnSync(["git", "remote", "get-url", "origin"], { cwd: root, stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString().trim().match(GITHUB_ORIGIN)?.[1] : undefined;
}

export const livePickup: PickupWorld = {
  now: Date.now,
  login: ghLogin,
  openPrs,
  github: githubOf,
  disabled: () => existsSync(PATHS.autoPickupDisabled),
  watcherPicked: () => readJson<{ enrolled?: string[] }>(PATHS.autoPickupWatcher, {}).enrolled ?? [],
  enroll: appendReport,
};
