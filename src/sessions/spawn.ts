/**
 * Starting an agent in a repo, in its own worktree by default, with a free nickname: a `claude --bg` session, or a T3
 * Code thread when `t3` in the config says so (ADR-0025).
 */
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { configModels, loadConfig } from "../config/config";
import { resolveRepo } from "../config/repos";
import type { Config } from "../sdk/config";
import type { SpawnResult } from "../sdk/extension";
import type { SessionModel, SessionModels } from "../sdk/factory";
import { readJson, writeJson } from "../shared/json-file";
import { modelArgs, sessionModel } from "../shared/models";
import { PATHS } from "../shared/paths";
import { startThread } from "../t3/threads";
import { listAgents } from "./agents";
import { hasBranch, worktreeBase, worktreeBranch } from "./git";
import { startOnMachine } from "./machine";
import { type Nicknames, pickNickname, takenNames } from "./nicknames";
import type { Spawned } from "./spawned";

const SESSION_ENV = new Set([
  "REMY_ROLE",
  "CLAUDECODE",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "T3CODE_THREAD_ID",
]);

/**
 * The environment for a `claude --bg` this process starts. It drops the variables that tie a process to the session
 * running this command (the coordinator), or the agent would inherit its session id, inbox and REMY_ROLE.
 */
export const agentEnv = (env: Record<string, string | undefined> = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && !SESSION_ENV.has(k))) as Record<
    string,
    string
  >;

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

/**
 * A `claude --bg` session is started by Claude Code's own background process, not by this one, so it doesn't inherit
 * this environment. A Remy running on another REMY_DIR hands it on through the session's settings, or the agent's
 * hooks would report to the default ~/.remy.
 */
export const remyDirArgs = (env: Record<string, string | undefined> = process.env) =>
  env.REMY_DIR ? ["--settings", JSON.stringify({ env: { REMY_DIR: env.REMY_DIR } })] : [];

/**
 * How an agent ends its turns. Remy posts the last message of each turn to the agent's thread (`agent-updates`), so
 * that message is the user's whole view of the work: short, outcome first, and ending on what comes next. It goes in
 * the system prompt rather than the task, so it holds for every turn and survives `spawnTemplate`. It rides on the
 * session: `--system-prompt-snapshot` (on by default for background sessions) records it on the first request and every
 * later request and `remy resume` sends the record as-is, until the conversation is compacted; a resumed session
 * (started without the flag) may lose it after compaction.
 */
export const TURN_REPORT = `The last message of each of your turns is posted to the user's Slack or Telegram thread for this task, where they read it, often on a phone. Write it for them:
- Lead with the outcome in a line or two: what is done, what changed, or what blocks you.
- Then only what they need: the PR link, how you verified it, what didn't work or is left out. No file-by-file walkthrough and no restating the task; the details belong in the PR.
- End with a \`Next:\` line. If you need the user, give your recommendation first and end the message on the one decision as a question, with the \`?\` as the last character, so a word answers it and nothing follows it. Example: \`Next: I recommend merging now, since CI is green. Merge it?\` That question is the only one in the message, with no other line ending in \`?\`, since any question puts you on the user's waiting list. Keep the \`Next:\` line short enough to read in a list; put longer reasoning on the line before it. Otherwise say what happens next and who does it: the follow-up you recommend (and will do if they say go), or that nothing is needed from them.
- Keep it under about 10 lines, in Slack mrkdwn: *bold*, _italic_, \`code\`, <https://url|label>, no headings or tables.
Decide what you can decide yourself and carry on; don't stop to ask what isn't the user's call.`;

/** A factory step agent reports through `remy report`, not its turns, so only other agents get `TURN_REPORT`. */
export const turnReportArgs = (role: string | undefined) => (role ? [] : ["--append-system-prompt", TURN_REPORT]);

/** Whether new agents start as T3 Code threads. */
export const startsInT3 = (config: Pick<Config, "t3">) => !!config.t3 && config.t3.enabled !== false;

/**
 * Refuses to start an agent in T3 with rights other than those asked for: T3's command only starts threads with full
 * access, so the config has to say that is meant, and a mode asked for this one agent can't be had.
 */
export function checkT3Access(config: Pick<Config, "t3">, mode: string | undefined) {
  if (config.t3?.fullAccess !== true)
    throw new Error(
      'T3 starts every agent with full access (no permission checks). Set "t3": { "fullAccess": true } to allow that, or "enabled": false to start agents with `claude --bg`',
    );
  if (mode && mode !== "bypassPermissions")
    throw new Error(
      `T3 can't start an agent in permission mode "${mode}": its command only starts them with full access`,
    );
}

/** T3's command takes no system prompt, so what `turnReportArgs` puts there ends the agent's first message instead. */
export const t3Prompt = (prompt: string, role: string | undefined) =>
  role ? prompt : `${prompt}\n\n---\nHow to end your turns, this one and every later one:\n${TURN_REPORT}`;

/** What a remote step agent hands in instead of running `remy report`, which would write to its own machine's files. */
const VERDICT = {
  type: "object",
  properties: { verdict: { enum: ["pass", "fail", "fixed"] }, summary: { type: "string", minLength: 1 } },
  required: ["verdict", "summary"],
  additionalProperties: false,
};

/**
 * The result T3 has a remote step agent return, checked against a schema; undefined for agents that report nothing.
 * `forReporter` only when the prompt asks for `--for-reporter`: given the field, an agent fills it in regardless.
 */
export function verdictSchema(prompt: string, role: string | undefined) {
  if (!role) return undefined;
  if (!prompt.includes("--for-reporter")) return VERDICT;
  return { ...VERDICT, properties: { ...VERDICT.properties, forReporter: { type: "string" } } };
}

/** The first message of an agent on another machine. */
export const remotePrompt = (prompt: string, role: string | undefined) =>
  role
    ? `${prompt}

---
You run on another machine than Remy, so \`remy report\` can't reach it: don't run it, whatever this prompt or a skill says. Hand in the same as this turn's result instead: \`verdict\` is pass, fail or fixed, \`summary\` what you would give --summary, and \`forReporter\`, if the result has it, what you would give --for-reporter.`
    : t3Prompt(prompt, role);

/** What starting an agent takes, however it runs. */
type Start = {
  cwd: string;
  name: string;
  label: string;
  prompt: string;
  role?: string;
  /** The permission mode asked for this agent, over `spawnPermissionMode`. */
  mode?: string;
  worktree: boolean;
  config: Config;
} & Required<SessionModel>;

/** What a started agent is recorded with, besides what every agent is. */
type Started = Pick<Spawned[string], "id" | "t3"> & { output: string };

function startBackground(s: Start): Started {
  const cmd = ["claude", "--bg", "-n", s.name, "--permission-mode", s.mode ?? s.config.spawnPermissionMode];
  if (s.worktree) cmd.push("-w", s.label);
  cmd.push(...modelArgs(s), ...remyDirArgs(), ...turnReportArgs(s.role), s.prompt);
  const r = Bun.spawnSync(cmd, { cwd: s.cwd, stdout: "pipe", stderr: "pipe", env: agentEnv() });
  const output = (r.stdout.toString() + r.stderr.toString()).trim();
  if (r.exitCode !== 0) throw new Error(`claude --bg failed (${r.exitCode}): ${output}`);
  return { id: output.match(/\b([0-9a-f]{6,}(?:-[0-9a-f-]+)?)\b/i)?.[1], output };
}

/** On the first of the configured machines that can take the agent, else here; `output` says why not on the others. */
async function startInT3(s: Start): Promise<Started> {
  // T3 lists threads by title, where a kitchen name alone says nothing.
  const title = `${s.name} · ${s.label}`;
  const { started, skipped } = await startOnMachine(
    {
      ...s,
      title,
      prompt: remotePrompt(s.prompt, s.role),
      branch: worktreeBranch(s.label),
      mode: s.mode ?? s.config.spawnPermissionMode,
      result: verdictSchema(s.prompt, s.role),
    },
    s.config.t3 ?? {},
  );
  const why = skipped.length ? ` (${skipped.join("; ")})` : "";
  if (!started) {
    const here = await startHere(s, title);
    return { ...here, output: `${here.output}${why && ` on this machine${why}`}` };
  }
  const { id, link, machine, run } = started;
  return { id, t3: { title, link, machine, run }, output: `T3 thread ${id} on ${machine.label}${why}` };
}

async function startHere(s: Start, title: string): Promise<Started> {
  checkT3Access(s.config, s.mode);
  const worktree = s.worktree ? { base: await worktreeBase(s.cwd), branch: worktreeBranch(s.label) } : undefined;
  const { model, effort, cwd: repo } = s;
  const thread = await startThread({ repo, title, prompt: t3Prompt(s.prompt, s.role), model, effort, worktree });
  return { id: thread.id, t3: { title, link: thread.link, cwd: thread.cwd }, output: `T3 thread ${thread.id}` };
}

/**
 * `slack`: the Slack thread a task came from, where the agent then reports; `taskText` is what `{task}` in
 * `spawnTemplate` becomes when it isn't `task` itself (for a Slack task, the thread; `task` is the coordinator's brief).
 * `prompt`: the agent's whole prompt, sent as is instead of `task` through `spawnTemplate`; `task` then only describes it.
 * `role` and `pr`: an agent the factory starts for a pipeline step, and the PR it is for.
 * `step` and `models`: what picks its model and effort (shared/models.ts); `models` are the repo's, over yours.
 */
export async function spawnAgent(opts: {
  repo: string;
  task: string;
  name?: string;
  worktree?: boolean;
  permissionMode?: string;
  slack?: Spawned[string]["slack"];
  taskText?: string;
  prompt?: string;
  role?: string;
  pr?: string;
  step?: string;
  models?: SessionModels;
}): Promise<SpawnResult> {
  const config = loadConfig();
  const { model, effort } = sessionModel(opts.step ?? "implement", opts.models, configModels(config));
  const cwd = resolveRepo(opts.repo, config.repoRoots);
  const live = (await listAgents()).map((a) => a.name);
  const taken = takenNames(live, readJson<Nicknames>(PATHS.nicknames, {}), readJson<Spawned>(PATHS.spawned, {}));
  let name = opts.name ? slug(opts.name) : pickNickname(taken);
  for (let i = 2; taken.has(name); i++) name = `${slug(opts.name!)}-${i}`;
  // The session goes by its kitchen name; the worktree (and its branch) by what it's for.
  let label = slug(`${basename(cwd)}-${opts.task.split(/\s+/).slice(0, 4).join(" ")}`);
  const base = label;
  const inT3 = startsInT3(config);
  // T3 keeps its worktrees elsewhere, but the branch would collide, and those on other machines only Remy's record knows.
  const remote = new Set(Object.values(readJson<Spawned>(PATHS.spawned, {})).map((x) => x.t3?.machine && x.label));
  const used = (l: string) =>
    existsSync(join(cwd, ".claude", "worktrees", l)) || (inT3 && (hasBranch(cwd, worktreeBranch(l)) || remote.has(l)));
  for (let i = 2; used(label); i++) label = `${base}-${i}`;

  const prompt = opts.prompt ?? config.spawnTemplate.replaceAll("{task}", opts.taskText ?? opts.task);
  const worktree = opts.worktree ?? config.spawnWorktree;
  const { role, permissionMode: mode } = opts;
  const s: Start = { cwd, name, label, prompt, role, mode, worktree, config, model, effort };
  const { id, t3, output } = inT3 ? await startInT3(s) : startBackground(s);

  const spawned = readJson<Spawned>(PATHS.spawned, {});
  spawned[name] = {
    id,
    repo: cwd,
    label,
    task: opts.task,
    startedAt: Date.now(),
    slack: opts.slack,
    role: opts.role,
    pr: opts.pr,
    step: opts.step,
    model,
    effort,
    t3,
  };
  writeJson(PATHS.spawned, spawned);
  return { name, label, id, cwd, worktree, output, model, effort, link: t3?.link, machine: t3?.machine?.label };
}
