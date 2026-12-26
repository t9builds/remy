import { expect, test } from "bun:test";
import { homedir, tmpdir } from "node:os";
import type { AgentRow } from "./agents";
import type { RemyEvent } from "./events";
import {
  type Candidate,
  copyOf,
  formatResumed,
  resumable,
  resumeCommand,
  resumeEnv,
  resumePrompt,
  resumeReason,
  resumeSession,
  rowOf,
  STUCK_MS,
  toResume,
} from "./resume";
import type { Spawned } from "./spawned";

const now = 1_800_000_000_000;
const spawn: Spawned[string] = { id: "4194a580", repo: "/r", label: "r-fix", task: "fix it", startedAt: 1 };
const sid = "4194a580-4c1f-4c64-8bfc-46878c7e1373";
const row = (r: Partial<AgentRow> = {}): AgentRow => ({
  sessionId: sid,
  name: "pear",
  kind: "background",
  status: "busy",
  cwd: "/r/.claude/worktrees/r-fix",
  startedAt: 1,
  pid: 7,
  state: "working",
  ...r,
});
/** A background session whose process is gone: no pid and no status. */
const gone = (state: string) => row({ pid: undefined, status: undefined, state });
const asked = (ago: number): RemyEvent => ({
  ts: now - ago,
  event: "Notification",
  type: "permission_prompt",
  session_id: sid,
  message: "Claude needs your permission",
});
const reason = (c: Partial<Candidate>) => resumeReason({ spawn, row: row(), ...c }, now);

test("an agent whose process ended mid-task is resumed; one that was done or stopped is not", () => {
  expect(reason({ row: gone("working") })).toBe("its process had ended");
  expect(reason({ row: gone("blocked") })).toBe("its process had ended");
  expect(reason({ row: gone("done") })).toBeUndefined();
  expect(reason({ row: gone("stopped") })).toBeUndefined();
});

test("a live agent is resumed only after waiting STUCK_MS on a permission prompt", () => {
  const waiting = row({ status: "waiting", state: "blocked" });
  expect(reason({ row: waiting, last: asked(3 * 24 * 3_600_000) })).toBe("it waited 3 days on a permission prompt");
  expect(reason({ row: waiting, last: asked(STUCK_MS) })).toBe("it waited 1 h on a permission prompt");
  expect(reason({ row: waiting, last: asked(STUCK_MS - 1) })).toBeUndefined();
  // Waiting on a question is the user's to answer, not a stuck agent.
  expect(reason({ row: waiting, last: { ...asked(STUCK_MS * 5), type: "elicitation_dialog" } })).toBeUndefined();
  // The prompt was answered and the agent works again.
  expect(reason({ row: row(), last: asked(STUCK_MS * 5) })).toBeUndefined();
  expect(reason({ row: row({ status: "idle", state: "done" }) })).toBeUndefined();
});

test("finished, closed, removed and factory agents are left alone", () => {
  const dead = gone("working");
  expect(reason({ row: dead, pr: { state: "OPEN" } })).toBe("its process had ended");
  expect(reason({ row: dead, pr: { state: "MERGED" } })).toBeUndefined();
  expect(reason({ row: dead, pr: { state: "CLOSED" } })).toBeUndefined();
  const merged = { at: 1, pr: "https://github.com/o/r/pull/7", number: 7, cleanup: "stopped" };
  expect(reason({ row: dead, spawn: { ...spawn, merged } })).toBeUndefined();
  expect(reason({ row: dead, spawn: { ...spawn, role: "review", pr: merged.pr } })).toBeUndefined();
  expect(reason({ row: undefined })).toBeUndefined();
  expect(reason({ row: { ...dead, kind: "interactive" } })).toBeUndefined();
});

test("a spawn record finds its own session by id, not a later one that reused the name", () => {
  const later = row({ sessionId: "59833c56-7822", startedAt: 9 });
  expect(rowOf([later, row()], "pear", spawn)?.sessionId).toBe(sid);
  expect(rowOf([later], "pear", spawn)).toBeUndefined();
  expect(rowOf([row(), later], "pear")?.sessionId).toBe("59833c56-7822");
});

test("remy resume keeps its guards for a renamed session", () => {
  const renamed = [row({ name: "foo" })];
  const merged = { at: 1, pr: "https://github.com/o/r/pull/7", number: 7, cleanup: "stopped" };
  expect(() => resumable(renamed, { pear: { ...spawn, role: "review", pr: merged.pr } }, "foo")).toThrow(
    "remy factory retry https://github.com/o/r/pull/7",
  );
  expect(() => resumable(renamed, { pear: { ...spawn, merged } }, "foo")).toThrow("closed when its PR merged");
});

test("remy resume refuses sessions it must not continue", () => {
  const spawned: Spawned = { pear: spawn };
  expect(resumable([row()], spawned, "pear").sessionId).toBe(sid);
  expect(() => resumable([], spawned, "pear")).toThrow('no session "pear"');
  expect(() => resumable([row({ kind: "interactive" })], spawned, "pear")).toThrow("runs in a terminal");
  // A background session Remy didn't start resumes too.
  expect(resumable([row({ name: "mine" })], spawned, "mine").name).toBe("mine");
});

test("the resume command continues the same session: no options, only the prompt", () => {
  const prompt = resumePrompt("its process had ended");
  expect(resumeCommand(sid, prompt)).toEqual(["claude", "--bg", "--resume", sid, prompt]);
  expect(prompt).toStartWith("Remy resumed this session: its process had ended. Carry on with your task");
});

test("the resume runs without the coordinator's session variables or a terminal wrapper's", () => {
  const env = resumeEnv({
    PATH: "/bin",
    REMY_DIR: "/tmp/remy",
    REMY_ROLE: "coordinator",
    CLAUDE_CODE_SESSION_ID: "x",
    CMUX_CLAUDE_WRAPPER_SHIM: "1",
    CMUX_SURFACE_ID: "s",
  });
  expect(env).toEqual({ PATH: "/bin", REMY_DIR: "/tmp/remy" });
});

test("a copy Claude Code started instead of resuming is noticed", () => {
  expect(
    copyOf(
      "note: background session de201cd8 keeps its own saved options, so the flags you passed started a copy as 6dc12b6c. Without flags, the same command continues de201cd8 itself.\nbackgrounded · 6dc12b6c",
    ),
  ).toBe("6dc12b6c");
  expect(
    copyOf(
      "note: session de201cd8 is already running in the background, so this started a copy as 933efce2. `claude attach de201cd8` opens the original.",
    ),
  ).toBe("933efce2");
  expect(copyOf("note: woke session de201cd8 with its saved options (-n, --permission-mode).")).toBeUndefined();
});

test("one message per workspace lists what was resumed and what wasn't", () => {
  expect(
    formatResumed([
      { name: "pear", repo: "o/api", cwd: "/r", why: "it waited 3 days on a permission prompt" },
      { name: "thyme", cwd: "/r", why: "its process had ended", error: "didn't stop within 30 s" },
    ]),
  ).toBe(
    "♻️ *Agents that stopped before finishing their task*\n" +
      "• *pear* · o/api · it waited 3 days on a permission prompt; resumed\n" +
      "• *thyme* · couldn't resume it (didn't stop within 30 s)",
  );
});

/** A fake machine: the listing shows the pid until `clearsAfter` listings have passed; the clock moves with sleeps. */
function world(opts: { live?: AgentRow; clearsAfter?: number; fail?: (cmd: string[]) => boolean; out?: string } = {}) {
  const calls: string[][] = [];
  const seen: unknown[] = [];
  let listed = 0;
  let clock = 0;
  const base = opts.live ?? row();
  return {
    calls,
    seen,
    w: {
      run: (cmd: string[], o?: unknown) => {
        calls.push(cmd);
        seen.push(o);
        const ok = !opts.fail?.(cmd);
        return { ok, out: cmd[1] === "--bg" ? (opts.out ?? "resumed") : "" };
      },
      agents: async () => {
        listed++;
        const cleared = base.pid && listed > 1 + (opts.clearsAfter ?? 0);
        return [cleared ? { ...base, pid: undefined } : base];
      },
      spawned: () => ({ pear: spawn }) as Spawned,
      sleep: async (ms: number) => {
        clock += ms;
      },
      now: () => clock,
      stopTimeoutMs: 30_000,
    },
  };
}

test("resumeSession stops a live agent, waits for its pid to clear, then resumes it", async () => {
  const { calls, w } = world({ clearsAfter: 2 });
  const r = await resumeSession("pear", "why", w);
  expect(r).toMatchObject({ name: "pear", sessionId: sid, stopped: true });
  expect(calls[0]).toEqual(["claude", "stop", sid.slice(0, 8)]);
  expect(calls[1]).toEqual(resumeCommand(sid, resumePrompt("why")));
  expect(calls).toHaveLength(2);
});

test("resumeSession does not stop an agent whose process is gone", async () => {
  const { calls, w } = world({ live: gone("working") });
  const r = await resumeSession("pear", "why", w);
  expect(r.stopped).toBe(false);
  expect(calls.map((c) => c[1])).toEqual(["--bg"]);
});

test("resumeSession throws when claude stop fails", async () => {
  const { calls, w } = world({ fail: (c) => c[1] === "stop" });
  await expect(resumeSession("pear", "why", w)).rejects.toThrow("couldn't stop pear");
  expect(calls).toHaveLength(1);
});

test("resumeSession throws when the pid never clears within 30 s", async () => {
  const { calls, w } = world({ clearsAfter: 1_000_000 });
  await expect(resumeSession("pear", "why", w)).rejects.toThrow("pear didn't stop within 30 s");
  expect(calls.map((c) => c[1])).toEqual(["stop"]);
});

test("resumeSession throws when the resume command fails", async () => {
  const { w } = world({ live: gone("working"), fail: (c) => c[1] === "--bg" });
  await expect(resumeSession("pear", "why", w)).rejects.toThrow("claude --bg --resume failed");
});

test("resumeSession removes the copy Claude Code started, and throws", async () => {
  const { calls, w } = world({ live: gone("working"), out: "started a copy as abcdef123456" });
  await expect(resumeSession("pear", "why", w)).rejects.toThrow("started a copy instead of resuming pear");
  expect(calls.at(-1)).toEqual(["claude", "rm", "abcdef123456"]);
});

test("resumeSession resumes from the session's folder, else ~, without cmux or session variables", async () => {
  const saved = { cmux: process.env.CMUX_TEST_X, sid: process.env.CLAUDE_CODE_SESSION_ID };
  process.env.CMUX_TEST_X = "1";
  process.env.CLAUDE_CODE_SESSION_ID = "x";
  try {
    const here = world({ live: gone("working") });
    here.w.agents = async () => [{ ...gone("working"), cwd: tmpdir() }];
    await resumeSession("pear", "why", here.w);
    const o = here.seen[0] as { cwd: string; env: Record<string, string> };
    expect(o.cwd).toBe(tmpdir());
    expect(Object.keys(o.env).filter((k) => k.startsWith("CMUX_"))).toEqual([]);
    expect(o.env.CLAUDE_CODE_SESSION_ID).toBeUndefined();

    const away = world({ live: gone("working") });
    away.w.agents = async () => [{ ...gone("working"), cwd: "/nonexistent/remy-gone-folder" }];
    await resumeSession("pear", "why", away.w);
    expect((away.seen[0] as { cwd: string }).cwd).toBe(homedir());
  } finally {
    if (saved.cmux === undefined) delete process.env.CMUX_TEST_X;
    else process.env.CMUX_TEST_X = saved.cmux;
    if (saved.sid === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = saved.sid;
  }
});

const todo = (over: Parameters<typeof toResume>[1] = {}) =>
  toResume(now, {
    spawned: () => ({ pear: spawn }),
    agents: async () => [gone("working")],
    latest: () => new Map(),
    exists: () => true,
    lookup: async () => ({ repo: "o/r" }),
    ...over,
  });

test("toResume leaves an agent whose last-event folder is gone, even if its row's folder exists", async () => {
  const worktree = "/r/.claude/worktrees/moved";
  const last: RemyEvent = { ...asked(0), event: "Stop", cwd: worktree };
  const exists = (p: string) => p !== worktree;
  expect(await todo({ latest: () => new Map([[sid, last]]), exists })).toEqual([]);
  expect(await todo({ exists })).toHaveLength(1);
});

test("toResume leaves an agent whose PR at its folder is merged", async () => {
  expect(await todo({ lookup: async () => ({ repo: "o/r", pr: { state: "MERGED" } }) })).toEqual([]);
});

test("toResume returns a gone agent with why, the last event's folder and its repo", async () => {
  const cwd = "/r/.claude/worktrees/moved";
  const seen: string[] = [];
  const out = await todo({
    latest: () => new Map([[sid, { ...asked(0), event: "Stop", cwd }]]),
    lookup: async (c) => {
      seen.push(c);
      return { repo: "o/r" };
    },
  });
  expect(out).toEqual([{ name: "pear", why: "its process had ended", cwd, repo: "o/r" }]);
  expect(seen).toEqual([cwd]);
});

test("an agent in T3 is resumed by a message to its thread, unless it works or asks", async () => {
  const thread = (status: string) =>
    row({ sessionId: "mcp:1", kind: "t3", status, link: "https://t3/1", pid: undefined });
  const spawned: Spawned = { pear: { ...spawn, id: "mcp:1", t3: { title: "pear · r-fix" } } };
  const sent: string[] = [];
  const resume = (status: string) =>
    resumeSession("pear", "why", {
      agents: async () => [thread(status)],
      spawned: () => spawned,
      sendToThread: async (id, text) => void sent.push(`${id} ${text}`),
      run: () => {
        throw new Error("claude was asked");
      },
    });
  expect(await resume("failed")).toMatchObject({ sessionId: "mcp:1", output: "T3 thread https://t3/1" });
  expect(sent).toEqual([`mcp:1 ${resumePrompt("why")}`]);
  expect(resume("busy")).rejects.toThrow("pear is working: https://t3/1");
  expect(resume("waiting")).rejects.toThrow("remy send pear");
  expect(resume("unreachable")).rejects.toThrow("T3 doesn't answer");
  // `remy start` leaves T3's threads to T3.
  expect(resumeReason({ spawn: spawned.pear!, row: thread("failed") }, now)).toBeUndefined();
});
