/** Which linked machine an agent starts on, and starting it there (ADR-0026). Without one, it starts on this machine. */
import type { T3Settings } from "../sdk/config";
import { REMY_DIR } from "../shared/paths";
import { type LinkedMachine, linkedMachines, type Machine, machineNamed, projectFor, shortOf } from "../t3/machines";
import { type CallTool, callTool, loginEnding, readLogin, ToolError } from "../t3/mcp";
import { startRemoteThread } from "../t3/remote-threads";
import { githubRepoOf, originHead } from "./git";

/** Claude Code's permission modes as T3's runtime modes. `plan` and the rest have none that means the same. */
const RUNTIME_MODES: Record<string, string> = {
  default: "approval-required",
  acceptEdits: "auto-accept-edits",
  auto: "auto",
  bypassPermissions: "full-access",
};
/** T3's runtime modes from the narrowest: a link to a machine allows its own and those before it. */
const BY_REACH = ["read-only", "approval-required", "auto-accept-edits", "auto", "full-access"];

/** T3's runtime mode for agents asked to run in Claude Code's `mode`; undefined when T3 has none that means the same. */
export const runtimeMode = (mode: string) => RUNTIME_MODES[mode];

/** Whether a link with `access` lets an agent run in T3's `mode`. */
export const allows = (access: string, mode: string) => BY_REACH.indexOf(access) >= BY_REACH.indexOf(mode);

/** An agent to start, as far as another machine needs to know it. */
export type RemoteAgent = {
  /** The repo's checkout on this machine. */
  cwd: string;
  title: string;
  prompt: string;
  branch: string;
  model: string;
  effort: string;
  /** Claude Code's permission mode. */
  mode: string;
  worktree: boolean;
  result?: object;
};

export type RemoteStarted = { id: string; run?: string; link: string; machine: Machine };

/** Why the agent can't run anywhere but here, if so. */
function boundHere(a: RemoteAgent) {
  // Without a worktree of its own it would work in someone's checkout over there.
  if (!a.worktree) return "the agent has no worktree of its own";
  return a.prompt.includes(REMY_DIR) ? "its task has files on this machine" : undefined;
}

/** Why `m` can't take the agent now, else its T3 project for the repo. */
async function placeOn(m: LinkedMachine, repo: string, mode: string, call: CallTool) {
  if (!m.reachable) return { why: "doesn't answer" };
  if (!allows(m.access, mode)) return { why: `is linked with ${m.access} access, not ${mode}` };
  const [short, project] = await Promise.all([shortOf(m.id, call), projectFor(m.id, repo, call)]);
  if (short.length) return { why: `is short of ${short.join(" and ")}` };
  return project ? { project } : { why: `has no T3 project for ${repo}` };
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Start the agent on `m`, or say why not. */
async function tryOn(
  m: LinkedMachine,
  a: RemoteAgent,
  at: { repo: string; base: string; mode: string },
  call: CallTool,
): Promise<RemoteStarted | string> {
  const place = await placeOn(m, at.repo, at.mode, call).catch((e) => ({ why: `: ${reason(e)}`, project: undefined }));
  if (!place.project) return `${m.label} ${place.why}`;
  const { title, prompt, model, effort, result } = a;
  const machine = { id: m.id, label: m.label };
  const worktree = { base: at.base, branch: a.branch };
  const o = { machine, project: place.project, title, prompt, model, effort, mode: at.mode, worktree, result };
  try {
    return { ...(await startRemoteThread(o, call)), machine };
  } catch (e) {
    if (e instanceof ToolError && e.mayHaveRun)
      throw new Error(
        `"${title}" may have started on ${m.label}, so it wasn't started again; look there. ${e.message}`,
      );
    return `${m.label}: ${reason(e)}`;
  }
}

/**
 * Start the agent on the first of the configured `machines` that can take it. `skipped` says why the others didn't; with
 * no `started` the agent starts on this machine. Throws when a start's answer was lost and the agent may be running:
 * starting it again elsewhere would do the work twice.
 */
export async function startOnMachine(
  a: RemoteAgent,
  settings: Pick<T3Settings, "machines">,
  call: CallTool = callTool,
): Promise<{ started?: RemoteStarted; skipped: string[] }> {
  const names = settings.machines ?? [];
  if (!names.length) return { skipped: [] };
  const [repo, base, mode] = [githubRepoOf(a.cwd), await originHead(a.cwd), runtimeMode(a.mode)];
  if (!repo || !base) return { skipped: ["the repo has no GitHub origin"] };
  if (!mode) return { skipped: [`T3 has no permission mode "${a.mode}"`] };
  const bound = boundHere(a);
  if (bound) return { skipped: [bound] };
  let linked: LinkedMachine[];
  try {
    linked = await linkedMachines(call);
  } catch (e) {
    return { skipped: [reason(e)] };
  }
  const skipped: string[] = [];
  for (const name of names) {
    const m = machineNamed(linked, name);
    const tried = m ? await tryOn(m, a, { repo, base, mode }, call) : `${name} isn't linked in T3`;
    if (typeof tried !== "string") return { started: tried, skipped };
    skipped.push(tried);
  }
  return { skipped };
}

/** What to tell the user about Remy's T3 login, when it ends soon or has ended. */
export const loginWarning = () => loginEnding(readLogin(), Date.now());
