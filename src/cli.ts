#!/usr/bin/env bun
/** The `remy` command. Each command lives in cli/commands/; this file only picks one. */
import { parse } from "./cli/args";
import { daemon } from "./cli/commands/daemon";
import { factory, report } from "./cli/commands/factory";
import { post } from "./cli/commands/post";
import { resume } from "./cli/commands/resume";
import { send } from "./cli/commands/send";
import { spawn } from "./cli/commands/spawn";
import { start } from "./cli/commands/start";
import { changes, status, waitingList } from "./cli/commands/status";
import { t3 } from "./cli/commands/t3";
import { trace } from "./cli/commands/trace";
import { doctor } from "./cli/doctor";
import { runHook } from "./cli/hook";
import { setup } from "./cli/setup";
import { errorLine, formatChecks, formatHelp } from "./cli/ui";
import { REMY_DIR } from "./shared/paths";

const HELP = formatHelp("remy — a coordinator for your Claude Code sessions, in Slack or Telegram", [
  ["setup [workspace]", "Set up repo folders and workspaces (interactive)"],
  ["start", "Start the coordinator (and the daemon, if it isn't running); keep the terminal open"],
  ["daemon [stop]", "Run the daemon in the foreground, for launchd or systemd; stop stops a running one"],
  [
    "status [name] [--json] [--merged]",
    "Every session with repo, branch, PR and CI; a name shows that one in detail; --merged lists closed agents",
  ],
  ["queue [--json]", "What waits on you, most urgent first"],
  ["changes", "What changed since the last snapshot (updates it)"],
  ["spawn --repo <r> <task…>", "Start a background agent. Also --name, --mode, --no-worktree, --slack-task <id>"],
  [
    "resume <name>",
    "Carry on an agent's own session in the background, stopping it first if it's stuck; keeps its history and worktree",
  ],
  ["send <name> <message…>", "Message an agent that runs in T3 Code: its next turn, or the answer to its question"],
  ["t3 login | t3 machines", "Sign Remy in to T3 Code, to start agents on linked machines; list those machines"],
  [
    "factory [--json] | factory start <pr> | factory retry <pr> | factory check [repo]",
    "Where each PR stands in its factory pipeline; start runs one no session of yours is on; retry runs a held step again; check validates a repo's .remy/factory.ts",
  ],
  ["report <step> pass|fail|fixed --pr <url> --summary <text>", "A factory agent's verdict on its step"],
  [
    "trace <pr|agent> [--calls] [--json]",
    "What Remy's agents did for a PR, or one agent did: tools, skills, subagents, tokens, cost, verdicts; --calls lists each tool call",
  ],
  ["post [--workspace <w>] <text>", "Send yourself a test message"],
  ["doctor", "Check requirements, tokens and scopes"],
  ["dir", "Print remy's state folder"],
]);

const COMMANDS: Record<string, (args: string[]) => Promise<void>> = {
  hook: () => runHook(),
  status,
  queue: waitingList,
  changes: () => changes(),
  spawn,
  resume,
  send,
  t3,
  factory,
  report,
  trace,
  post,
  setup: async (args) => setup(parse(args, {}).positionals[0]),
  start, // the rest goes to claude
  daemon,
  doctor: async () => {
    const { ok, rows } = await doctor();
    console.log(formatChecks(rows));
    process.exit(ok ? 0 : 1);
  },
  dir: async () => console.log(REMY_DIR),
};

const [cmd = "help", ...args] = process.argv.slice(2);
try {
  if (cmd === "help" || cmd === "--help" || cmd === "-h" || args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    process.exit(0);
  }
  // Own keys only: `remy constructor` must not find Object.prototype.constructor.
  const run = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : undefined;
  if (!run) throw new Error(`unknown command "${cmd}"\n\n${HELP}`);
  await run(args);
} catch (e: any) {
  // Hooks must never fail a session.
  if (cmd === "hook") process.exit(0);
  console.error(errorLine(e?.message ?? String(e)));
  process.exit(1);
}
