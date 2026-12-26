/**
 * Runs the `t3` command, which talks to the T3 Code server running on this machine as this user; it needs no login.
 * Everything Remy asks of T3 goes through here, so tests replace this one function.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type T3 = (args: string[], stdin?: string) => Promise<{ ok: boolean; out: string; err: string }>;

/** Longer than a new worktree with a setup script takes to start; a T3 that hangs must not hang a look at the sessions. */
const TIMEOUT_MS = 60_000;

/** `t3` on PATH, else where T3 Code installs it: a daemon run by systemd or launchd may not have that folder on PATH. */
function t3Command() {
  const installed = join(homedir(), ".t3", "bin", "t3");
  return Bun.which("t3") ?? (existsSync(installed) ? installed : undefined);
}

export const t3: T3 = async (args, stdin) => {
  const command = t3Command();
  if (!command) return { ok: false, out: "", err: "no `t3` command on PATH or in ~/.t3/bin; install T3 Code" };
  const p = Bun.spawn([command, ...args], {
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
    timeout: TIMEOUT_MS,
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { ok: code === 0, out: out.trim(), err: err.trim() };
};

/** What went wrong, in a line: T3 prints a stack trace after some errors. */
export function t3Error(r: { out: string; err: string }) {
  const text = r.err || r.out;
  if (text.includes("ServerOwnsDatabaseError"))
    return "the T3 server still runs an older version than the `t3` command; restart it";
  return text.split("\n")[0]?.trim() || "`t3` failed without saying why";
}
