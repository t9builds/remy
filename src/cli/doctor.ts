/** `remy doctor`: what remy needs, checked. Returns rows so the CLI and setup can each show them their way. */

import { configStamp, loadConfig, readToken } from "../config/config";
import { askDaemon } from "../link/client";
import type { DaemonStatus } from "../link/protocol";
import { blocking } from "../messengers/messenger";
import { checkWorkspace } from "../messengers/workspaces";
import type { Config } from "../sdk/config";
import { allows, runtimeMode } from "../sessions/machine";
import { startsInT3 } from "../sessions/spawn";
import { PATHS } from "../shared/paths";
import { VERSION } from "../shared/version";
import { t3, t3Error } from "../t3/cli";
import { type LinkedMachine, linkedMachines, machineNamed } from "../t3/machines";
import { loginEnding, loginProblem, readLogin } from "../t3/mcp";
import type { CheckRow } from "./ui";

function sh(cmd: string[]) {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: (r.stdout.toString() + r.stderr.toString()).trim() };
}

/** The daemon's row: running, of this version and with the current config. Not running only warns: `remy start` starts it. */
function daemonCheck(s: DaemonStatus | undefined): CheckRow {
  if (!s)
    return {
      label: "remy daemon running",
      ok: false,
      optional: true,
      hint: "`remy start` starts it, or run it as a service (docs/setup.md → Run the daemon as a service)",
    };
  const label = `remy daemon ${s.version} running (pid ${s.pid}${s.coordinator ? ", coordinator connected" : s.held ? `, ${s.held} held for the coordinator` : ""})`;
  const why =
    s.version !== VERSION
      ? `remy ${VERSION} is installed`
      : s.config !== configStamp()
        ? "the config changed since it started"
        : "";
  if (!why) return { label, ok: true };
  return {
    label,
    ok: false,
    optional: true,
    hint: `${why}; \`remy start\` restarts the daemon, or restart its service`,
  };
}

/** A workspace that tracks PRs in Linear needs its API key; without one the tracker only logs. */
const linearChecks = (c: Config): CheckRow[] =>
  c.workspaces
    .filter((ws) => ws.linear)
    .map((ws) => ({
      label: `Linear API key (team ${ws.linear!.team})`,
      ok: !!readToken(ws.name, "linear"),
      optional: true,
      workspace: ws.name,
      hint: `run \`remy setup ${ws.name}\`, or set REMY_LINEAR_TOKEN_${ws.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`,
    }));

/** With `t3` on, its server has to answer, and the agents' hooks have to find this Remy. */
async function t3Checks(c: Config): Promise<CheckRow[]> {
  if (!startsInT3(c)) return [];
  const url = await t3(["mcp", "url"]);
  const rows: CheckRow[] = [
    { label: "T3 server answers", ok: url.ok, hint: t3Error(url) },
    {
      label: "T3 agents may have full access",
      ok: c.t3?.fullAccess === true,
      hint: `T3 starts agents with no permission checks; allow it with "t3": { "fullAccess": true } in ${PATHS.config}`,
    },
  ];
  if (c.t3?.machines?.length) rows.push(...(await machineChecks(c.t3.machines, c.spawnPermissionMode)));
  if (process.env.REMY_DIR)
    rows.push({
      label: "REMY_DIR in T3",
      ok: false,
      optional: true,
      hint: "agents in T3 get the T3 server's environment: start it with the same REMY_DIR, or their hooks report to ~/.remy",
    });
  return rows;
}

/** What keeps agents off the machine `name`, if anything. `mode` is the T3 runtime mode they need. */
function machineHint(m: LinkedMachine | undefined, mode: string | undefined) {
  if (!m) return "not linked in T3, or under another name; `remy t3 machines` lists them";
  if (!m.reachable) return "doesn't answer now; agents start on the next machine";
  if (mode && !allows(m.access, mode))
    return `linked with ${m.access} access, but spawnPermissionMode needs ${mode}: link it again with that`;
  return undefined;
}

/** Without these an agent starts on this machine instead, so none of them blocks. */
async function machineChecks(names: string[], permissionMode: string): Promise<CheckRow[]> {
  const row = (label: string, hint?: string): CheckRow => ({ label, ok: !hint, optional: true, hint });
  const login = readLogin();
  const problem = loginProblem(login);
  if (problem) return [row("T3 login", problem)];
  const rows = [row("T3 login", loginEnding(login, Date.now()))];
  const mode = runtimeMode(permissionMode);
  if (!mode)
    rows.push(row("agents on linked machines", `T3 has no permission mode "${permissionMode}" (spawnPermissionMode)`));
  try {
    const linked = await linkedMachines();
    rows.push(...names.map((name) => row(`machine ${name}`, machineHint(machineNamed(linked, name), mode))));
  } catch (e: any) {
    rows.push(row("linked machines", e?.message ?? String(e)));
  }
  return rows;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 18); don't add to it
export async function doctor(): Promise<{ ok: boolean; rows: CheckRow[] }> {
  const rows: CheckRow[] = [];
  const v = sh(["claude", "--version"]).out.match(/(\d+)\.(\d+)\.(\d+)/);
  const [major = 0, minor = 0, patch = 0] = v ? v.slice(1).map(Number) : [];
  rows.push({
    label: `Claude Code ${v?.[0] ?? "missing"}`,
    ok: major > 2 || (major === 2 && (minor > 1 || patch >= 224)),
    hint: "need 2.1.224+ (`claude update`)",
  });
  rows.push({ label: "gh authenticated", ok: sh(["gh", "auth", "status"]).ok, hint: "run `gh auth login`" });
  const daemon = await askDaemon<DaemonStatus>(PATHS.socket, "status").catch(() => undefined);
  rows.push(daemonCheck(daemon));
  for (const e of daemon?.extensions ?? [])
    if (e.error) rows.push({ label: `extension ${e.name}`, ok: false, optional: true, hint: `${e.error} (${e.from})` });
  const loaded = daemon?.extensions?.filter((e) => !e.error && !e.name.startsWith("builtin:")) ?? [];
  if (loaded.length) rows.push({ label: `extensions: ${loaded.map((e) => e.name).join(", ")}`, ok: true });
  const c = loadConfig();
  rows.push({ label: "at least one workspace", ok: c.workspaces.length > 0, hint: "run `remy setup`" });
  const perWorkspace = await Promise.all(
    c.workspaces.map(async (ws) => (await checkWorkspace(ws)).map((r) => ({ ...r, workspace: ws.name }))),
  );
  rows.push(...perWorkspace.flat());
  rows.push(...linearChecks(c));
  rows.push(...(await t3Checks(c)));
  // Telegram gives a bot's messages to one reader, so two workspaces can't share a bot.
  const byBot = new Map<string, string>();
  for (const ws of c.workspaces.filter((w) => w.telegram)) {
    const token = readToken(ws.name, "telegram-bot");
    const other = token && byBot.get(token);
    if (other)
      rows.push({
        label: "Telegram bot of its own",
        ok: false,
        workspace: ws.name,
        messenger: "telegram",
        hint: `uses the same bot as "${other}"; give it another bot, or remove one of them (\`remy setup\`)`,
      });
    else if (token) byBot.set(token, ws.name);
  }
  const catchAll = c.workspaces.filter((w) => !w.repos?.length && !w.paths?.length);
  if (catchAll.length > 1)
    rows.push({
      label: "one catch-all workspace",
      ok: false,
      optional: true,
      hint: `${catchAll.length} have no repos or paths; "${catchAll[0]!.name}" gets every unmatched session`,
    });
  return { ok: !blocking(rows).length, rows };
}
