import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REMY_DIR } from "../shared/paths";
import { type CallTool, ToolError } from "../t3/mcp";
import { allows, runtimeMode, startOnMachine } from "./machine";

const dir = mkdtempSync(join(tmpdir(), "remy-machine-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A checkout whose origin is acme/api on GitHub, with `main` as its default branch. */
function checkout(name: string, origin?: string) {
  const cwd = join(dir, name);
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: name && a[0] !== "init" ? cwd : dir });
  git("init", "-q", "-b", "main", cwd);
  if (!origin) return cwd;
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  git(...id, "commit", "-q", "--allow-empty", "-m", "x");
  git("remote", "add", "origin", origin);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  return cwd;
}
const cwd = checkout("api", "https://github.com/acme/api.git");
const agent = {
  cwd,
  title: "basil · api-fix",
  prompt: "Fix it",
  branch: "worktree-api-fix",
  model: "opus",
  effort: "high",
  mode: "auto",
  worktree: true,
};

type Fake = { status?: string; access?: string; short?: string; repos?: string[]; launch?: () => unknown };

/** Machines linked in T3 by label. Each has acme/api, answers, and is free unless it says otherwise. */
function t3(machines: Record<string, Fake>) {
  const started: string[] = [];
  const call: CallTool = async (tool, args: any) => {
    if (tool === "t3_environment_links")
      return {
        links: Object.entries(machines).map(([label, m]) => ({
          environmentId: `env-${label}`,
          label,
          status: m.status ?? "reachable",
          access: m.access ?? "auto",
          expiresAt: "2030-01-01T00:00:00Z",
        })),
      };
    const label = args.environmentId.slice(4);
    const m = machines[label]!;
    if (tool === "t3_environment_read")
      return { machine: { pressure: { memory: m.short ?? "none", cpu: "none", io: "none", disk: "none" } } };
    if (tool === "t3_project_list")
      return {
        projects: (m.repos ?? ["github.com/acme/api"]).map((canonicalKey) => ({
          id: `p-${label}`,
          repositoryIdentity: { canonicalKey },
        })),
        nextCursor: null,
      };
    if (tool === "t3_thread_list") return { threads: [] };
    if (m.launch) return m.launch();
    started.push(label);
    return { threadId: `mcp:${label}`, runId: "r1" };
  };
  return { started, call };
}
const on = (machines: Record<string, Fake>, order: string[], a: Partial<typeof agent> = {}) =>
  startOnMachine({ ...agent, ...a }, { machines: order }, t3(machines).call);

test("an agent starts on the first machine in the list, however T3 orders them", async () => {
  const r = await on({ Server: {}, Laptop: {} }, ["laptop", "Server"]);
  expect(r).toMatchObject({
    started: { id: "mcp:Laptop", machine: { id: "env-Laptop", label: "Laptop" } },
    skipped: [],
  });
});

test("one that is asleep, short of memory, without the repo or linked too narrowly is passed over, with the reason", async () => {
  const r = await on(
    {
      A: { status: "unreachable" },
      B: { short: "elevated" },
      C: { repos: ["github.com/acme/web"] },
      D: { access: "approval-required" },
      E: {},
    },
    ["A", "B", "C", "D", "Nope", "E"],
  );
  expect(r.started?.machine.label).toBe("E");
  expect(r.skipped).toEqual([
    "A doesn't answer",
    "B is short of memory",
    "C has no T3 project for acme/api",
    "D is linked with approval-required access, not auto",
    "Nope isn't linked in T3",
  ]);
});

test("a machine that refuses the start is passed over; with none left the agent starts here", async () => {
  const refuse = () => {
    throw new ToolError("the branch exists");
  };
  expect(await on({ A: { launch: refuse } }, ["A"])).toEqual({ skipped: ["A: the branch exists"] });
});

test("a start that may have gone through isn't repeated elsewhere", async () => {
  const lost = () => {
    throw new ToolError("no answer", true);
  };
  expect(on({ A: { launch: lost }, B: {} }, ["A", "B"])).rejects.toThrow("may have started on A");
});

test("an agent that needs this machine stays on it, and T3 isn't asked", async () => {
  const never: CallTool = () => Promise.reject(new Error("asked"));
  const why = async (a: Partial<typeof agent>) =>
    (await startOnMachine({ ...agent, ...a }, { machines: ["A"] }, never)).skipped;
  expect(await why({ worktree: false })).toEqual(["the agent has no worktree of its own"]);
  expect(await why({ prompt: `See ${REMY_DIR}/tasks/C1/shot.png` })).toEqual(["its task has files on this machine"]);
  expect(await why({ mode: "plan" })).toEqual(['T3 has no permission mode "plan"']);
  expect(await why({ cwd: checkout("local") })).toEqual(["the repo has no GitHub origin"]);
  expect(await startOnMachine(agent, {}, never)).toEqual({ skipped: [] });
});

test("without a login agents start here, and say why", async () => {
  const none: CallTool = () => Promise.reject(new ToolError("not signed in to T3"));
  expect(await startOnMachine(agent, { machines: ["A"] }, none)).toEqual({ skipped: ["not signed in to T3"] });
});

test("a link allows its own mode and narrower ones", () => {
  expect(runtimeMode("bypassPermissions")).toBe("full-access");
  expect(allows("auto", "auto")).toBeTrue();
  expect(allows("auto", "full-access")).toBeFalse();
  expect(allows("read-only", "approval-required")).toBeFalse();
});
