/** `~/.remy/events.jsonl`, the log the hooks append to and the daemon reads; rotated so it stays small. */
import { appendFileSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { ensureDir, readJsonl } from "../shared/json-file";
import { PATHS } from "../shared/paths";

/**
 * One line of ~/.remy/events.jsonl, written by the Stop/Notification/SessionEnd hooks of every session, and by the
 * PermissionRequest/PostToolUse/PostToolUseFailure hooks around a picker (AskUserQuestion). The UserPromptSubmit hook only names the
 * session (cli/hook.ts) and writes no event.
 */
export type RemyEvent = {
  ts: number;
  event: string; // Stop | Notification | SessionEnd | PermissionRequest | PostToolUse | PostToolUseFailure
  type?: string; // notification_type for Notification, reason for SessionEnd, the tool for the others
  session_id: string; // the thread's id for an agent in T3, which `claude_session` then is Claude Code's id of
  claude_session?: string;
  cwd?: string;
  message?: string;
  last?: string; // last_assistant_message on Stop, trimmed
  transcript_path?: string;
  permission_mode?: string;
};

/** The first `n` characters, and the last `end`. */
export function trim(s: unknown, n: number, end = 0): string | undefined {
  if (typeof s !== "string" || !s) return undefined;
  return s.length > n + end ? `${s.slice(0, n)}…${s.slice(s.length - end)}` : s;
}

/** A turn's last message, as events keep it: a question comes at its end. */
export const trimLast = (s: unknown) => trim(s, 3000, 1500);

/** More than `KEEP_LINES` of the longest lines (about 5 KB, cli/hook.ts), or every append would cut the file again. */
const MAX_BYTES = 10 * 1024 * 1024;
const KEEP_LINES = 2000;

/** Add an event to the file, which is cut back to its newest lines once it grows past `MAX_BYTES`. */
export function appendEvent(ev: RemyEvent) {
  ensureDir();
  appendFileSync(PATHS.events, `${JSON.stringify(ev)}\n`, { mode: 0o600 });
  rotate();
}

function rotate() {
  try {
    if (statSync(PATHS.events).size < MAX_BYTES) return;
    const lines = readFileSync(PATHS.events, "utf8").trimEnd().split("\n");
    // Via a temp file: the daemon, reading half a file, would lose its place in it and replay old events.
    const tmp = `${PATHS.events}.${process.pid}.tmp`;
    writeFileSync(tmp, `${lines.slice(-KEEP_LINES).join("\n")}\n`, { mode: 0o600 });
    renameSync(tmp, PATHS.events);
  } catch {}
}

export const readEvents = () => readJsonl<RemyEvent>(PATHS.events);
