/**
 * verify-remy's harness: runs this checkout's Remy against the "Remy Verify" Slack workspace and drives it as the
 * user, through Slack's API with the user's own token. One run per checkout; one run at a time per machine, since
 * every run reads the same DM. Usage: `bun .claude/skills/verify-remy/harness.ts <command>`, see `help`.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Config } from "../../../src/sdk/config";

const CHECKOUT = resolve(import.meta.dir, "../../..");
const ROOT = join(tmpdir(), "remy-verify");
const RUN = join(ROOT, `${basename(CHECKOUT)}-${Bun.hash(CHECKOUT).toString(36).slice(0, 6)}`);
const HOME = join(RUN, "home"); // REMY_DIR
const REPOS = join(RUN, "repos"); // repoRoots, with a fixture repo agents work in
const EVIDENCE = join(RUN, "evidence"); // one folder per run, kept by cleanup and later launches
const STATE = join(RUN, "run.json");
const LOCK = join(ROOT, "lock");
const CHANNEL = "remy-verify";

type Run = { id: string; daemonPid?: number; tmux?: string; dm: string; bot: string; user: string; since: string };

function die(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}
const keychain = (service: string) => {
  const r = spawnSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
};
const tokens = () => ({
  bot: keychain("remy-slack-bot-token:verify") ?? die("no bot token: run .claude/skills/verify-remy/setup.sh"),
  user: keychain("remy-verify-slack-user-token") ?? die("no user token: run .claude/skills/verify-remy/setup.sh"),
});

async function slack(token: string, method: string, args: Record<string, unknown> = {}): Promise<any> {
  for (;;) {
    // Form-encoded: Slack's read methods don't take JSON bodies.
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(args)) if (v !== undefined) form.set(k, String(v));
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    if (res.status === 429) {
      await Bun.sleep(Number(res.headers.get("retry-after") ?? 2) * 1000);
      continue;
    }
    const body: any = await res.json();
    if (!body.ok) throw new Error(`${method}: ${body.error}`);
    return body;
  }
}

const alive = (pid?: number) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const readRun = (): Run | undefined => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : undefined);
/** Who holds the verification lock: the run, and the launch that took it. */
const readLock = (): { run: string; pid: number } | undefined => {
  try {
    const l = JSON.parse(readFileSync(LOCK, "utf8"));
    return typeof l?.run === "string" ? l : undefined;
  } catch {
    return undefined;
  }
};
const mustRun = () => readRun() ?? die("no run: `harness.ts launch` first");
const saveRun = (r: Run) => writeFileSync(STATE, JSON.stringify(r, null, 2));
// What identifies the calling Claude Code session: handed on, a new agent would inherit its session id, inbox and
// REMY_ROLE. The same set as SESSION_ENV in src/sessions/spawn.ts.
const SESSION_ENV = [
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
];
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SESSION_ENV.includes(k)));
// A tmux session's processes take their environment from the tmux server, not from the client that asked for it,
// so the commands run in tmux unset these themselves.
const unsetSession = `env ${SESSION_ENV.map((k) => `-u ${k}`).join(" ")}`;
// `t3` is not on PATH everywhere; T3 Code installs it here.
const t3Env = { ...baseEnv, PATH: `${process.env.PATH}:${join(homedir(), ".t3", "bin")}` };
const remyEnv = { ...baseEnv, REMY_DIR: HOME, REMY_DAEMON_SERVICE: "0" };
const remy = (...args: string[]) =>
  spawnSync("bun", [join(CHECKOUT, "src/cli.ts"), ...args], { env: remyEnv, encoding: "utf8" });
const tmux = (...args: string[]) => spawnSync("tmux", args, { env: baseEnv, encoding: "utf8" });
const flag = (name: string, args: string[]) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};

/** The accounts: both tokens work, in one workspace, and the bot is in #remy-verify. */
async function accounts(quiet = false) {
  const t = tokens();
  const bot = await slack(t.bot, "auth.test");
  const user = await slack(t.user, "auth.test");
  if (bot.team_id !== user.team_id) die(`the tokens are from different workspaces: ${bot.team} / ${user.team}`);
  const dm = (await slack(t.user, "conversations.open", { users: bot.user_id })).channel.id;
  // The app both tokens belong to: Remy must trust its posts as the user (`slack.trustedApps`).
  const app = (await slack(t.bot, "bots.info", { bot: bot.bot_id })).bot.app_id as string;
  const list = await slack(t.user, "conversations.list", { types: "public_channel", limit: 1000 });
  const ch = list.channels.find((c: any) => c.name === CHANNEL);
  const inChannel = ch && (await slack(t.bot, "conversations.info", { channel: ch.id })).channel.is_member;
  if (!quiet)
    console.log(`✓ ${user.team}: you are ${user.user} (${user.user_id}), the bot is ${bot.user} (${bot.user_id})`);
  if (!quiet)
    console.log(inChannel ? `✓ the bot is in #${CHANNEL}` : `! the bot isn't in #${CHANNEL}: create it and /invite it`);
  return { dm, app, bot: bot.user_id as string, user: user.user_id as string, channel: ch?.id as string | undefined };
}

/** Wait until `ok` holds, up to `seconds`. */
async function until<T>(seconds: number, ok: () => Promise<T | undefined> | T | undefined) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await Bun.sleep(1000)) {
    const v = await ok();
    if (v) return v;
  }
  return undefined;
}

/**
 * Take the verification lock, or die. It names this launch's pid too: until the daemon is up, that is the only sign
 * the holder is alive. The lock is linked into place already written, so no one sees it empty; one that can't be
 * read is held, not dead.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 24); don't add to it
function takeLock() {
  const tmp = `${LOCK}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ run: RUN, pid: process.pid }));
  const take = () => {
    try {
      linkSync(tmp, LOCK);
      return true;
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      return false;
    }
  };
  const read = (path: string) => {
    try {
      return readFileSync(path, "utf8");
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
      return undefined; // released in between
    }
  };
  const busy = () =>
    die(
      `another verification runs (${readLock()?.run ?? "unknown"}); one at a time, since every run reads the same DM`,
    );
  // die() exits without unwinding, so the tmp file goes with the process.
  process.once("exit", () => rmSync(tmp, { force: true }));
  // A few tries: each ends in taking the lock, dying, or finding it released or taken over meanwhile.
  for (let i = 0; i < 3; i++) {
    if (take()) return;
    const raw = read(LOCK);
    if (raw === undefined) continue;
    const held = readLock();
    if (!held) die(`${LOCK} can't be read: remove it if no verification runs`);
    let daemon: number | undefined;
    try {
      daemon = JSON.parse(readFileSync(join(held.run, "run.json"), "utf8")).daemonPid;
    } catch {} // no run.json yet, or half written: the launcher pid decides
    if (alive(held.pid) || alive(daemon)) {
      if (held.run === RUN) die("this checkout already has a run: `harness.ts cleanup` first");
      busy();
    }
    // A dead holder's lock: move it aside under a name only this launch uses, so a rival that saw the same dead
    // lock can't delete the one we are about to take.
    const aside = `${LOCK}.${process.pid}`;
    try {
      renameSync(LOCK, aside);
    } catch (e: any) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    if (read(aside) === raw) {
      rmSync(aside, { force: true });
      continue;
    }
    // The rival took it first: what we moved is its live lock, so put it back. Best-effort: a third launch
    // arriving between the rename and the link can take the lock, which needs three concurrent launches.
    try {
      linkSync(aside, LOCK);
    } catch {}
    rmSync(aside, { force: true });
    busy();
  }
  busy();
}

async function launch(args: string[]) {
  mkdirSync(ROOT, { recursive: true });
  // Take the lock before any network call, so two launches can't both pass a check.
  takeLock();
  // A launch that dies before its daemon starts gives the lock back.
  process.once("exit", () => {
    try {
      if (!alive(readRun()?.daemonPid) && readLock()?.pid === process.pid) rmSync(LOCK, { force: true });
    } catch {}
  });
  if (alive(readRun()?.daemonPid)) die("this checkout already has a run: `harness.ts cleanup` first");
  // A leftover run of this checkout may still have a coordinator or agents: stop them before its state goes.
  if (readRun()) {
    await cleanup();
  }
  const a = await accounts();
  for (const d of [HOME, REPOS, STATE]) rmSync(d, { recursive: true, force: true });
  for (const d of [HOME, EVIDENCE, join(REPOS, "fixture")]) mkdirSync(d, { recursive: true });
  // A fixture repo for agents the coordinator starts, so nothing touches real repos.
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: join(REPOS, "fixture") });
  writeFileSync(join(REPOS, "fixture", "README.md"), "# fixture\n\nA repo verify-remy's agents work in.\n");
  spawnSync("git", ["add", "."], { cwd: join(REPOS, "fixture") });
  spawnSync("git", ["commit", "-qm", "fixture"], { cwd: join(REPOS, "fixture") });
  const inT3 = args.includes("--t3");
  if (inT3) t3Fixture();
  await trust(join(REPOS, "fixture"));
  const id = new Date().toISOString().replace(/[:.]/g, "-");
  writeFileSync(
    join(HOME, "config.json"),
    JSON.stringify(
      {
        workspaces: [{ name: "verify", slack: { userId: a.user, transport: "poll", trustedApps: [a.app] } }],
        repoRoots: [REPOS],
        coordinatorName: `remy-verify-${id.slice(11, 19)}`,
        digestMinutes: 1,
        tickSeconds: 15,
        spawnWorktree: false,
        // The scenarios test the relay, not the implement skill: agents get their task as is.
        spawnTemplate: "{task}",
        autonomy: "notify",
        ...(inT3 && { t3: { fullAccess: true }, spawnWorktree: true }),
      } satisfies Partial<Config>,
      null,
      2,
    ),
  );
  const since = String(Date.now() / 1000);
  const out = openSync(join(HOME, "daemon.log"), "a");
  const d = spawn("bun", [join(CHECKOUT, "src/cli.ts"), "daemon"], {
    cwd: REPOS,
    env: remyEnv,
    detached: true,
    stdio: ["ignore", out, out],
  });
  d.unref();
  const run: Run = { id, daemonPid: d.pid, dm: a.dm, bot: a.bot, user: a.user, since };
  saveRun(run);
  const up = await until(30, () => /started \S+ verify/.test(readFileSync(join(HOME, "daemon.log"), "utf8")));
  if (!up) die(`the daemon didn't start; see ${join(HOME, "daemon.log")}`);
  console.log(`✓ daemon ${d.pid} for ${CHECKOUT} (REMY_DIR=${HOME})`);
  if (args.includes("--coordinator")) await coordinator(run);
  console.log(`evidence: ${join(EVIDENCE, id)}`);
}

/**
 * An agent in T3 runs in the T3 server's environment with the installed plugin, so the fixture repo's own settings turn
 * that off, run this checkout's hooks and name the run's REMY_DIR. Its worktrees have the file because it's committed.
 */
function t3Fixture() {
  const fixture = join(REPOS, "fixture");
  const root = "$" + "{CLAUDE_PLUGIN_ROOT}";
  const { hooks } = JSON.parse(readFileSync(join(CHECKOUT, "hooks", "hooks.json"), "utf8").replaceAll(root, CHECKOUT));
  mkdirSync(join(fixture, ".claude"));
  writeFileSync(
    join(fixture, ".claude", "settings.json"),
    JSON.stringify({ env: { REMY_DIR: HOME }, enabledPlugins: { "remy@remy": false }, hooks }, null, 2),
  );
  spawnSync("git", ["add", "."], { cwd: fixture });
  spawnSync("git", ["commit", "-qm", "settings"], { cwd: fixture });
}

/**
 * Accept Claude Code's trust prompt for `dir` in a throwaway session: agents started with `claude --bg` can't ask,
 * and won't start in a folder that isn't trusted.
 */
async function trust(dir: string) {
  const name = `remy-verify-trust-${Bun.hash(dir).toString(36).slice(0, 6)}`;
  tmux(
    "new-session",
    "-d",
    "-s",
    name,
    "-x",
    "200",
    "-y",
    "50",
    `cd ${JSON.stringify(dir)} && ${unsetSession} REMY_DIR=${JSON.stringify(HOME)} claude`,
  );
  let answered = false;
  const done = await until(30, () => {
    const pane = tmux("capture-pane", "-p", "-t", name).stdout ?? "";
    if (!answered && /Yes, I trust this folder/.test(pane)) {
      answered = true;
      tmux("send-keys", "-t", name, "Down");
      tmux("send-keys", "-t", name, "Enter");
      return undefined;
    }
    return /^❯/m.test(pane) && !/Enter to confirm/.test(pane);
  });
  tmux("kill-session", "-t", name);
  if (!done) die(`couldn't trust ${dir} in Claude Code`);
}

/** The coordinator: this checkout's Claude Code plugin, prompt and channel, in a tmux session. */
async function coordinator(run: Run) {
  const name = `remy-verify-${run.id.slice(11, 19)}`;
  writeFileSync(
    join(HOME, "mcp.json"),
    JSON.stringify({
      mcpServers: { remy: { command: "bun", args: [join(CHECKOUT, "src/channel.ts")], env: { REMY_DIR: HOME } } },
    }),
  );
  const cmd = [
    `cd ${JSON.stringify(REPOS)} &&`,
    `${unsetSession} REMY_DIR=${JSON.stringify(HOME)} REMY_ROLE=coordinator`,
    "claude -n",
    name,
    `--plugin-dir ${JSON.stringify(CHECKOUT)}`,
    `--settings '{"enabledPlugins":{"remy@remy":false}}'`,
    "--permission-mode auto",
    `--mcp-config ${JSON.stringify(join(HOME, "mcp.json"))}`,
    "--dangerously-load-development-channels server:remy",
    `--append-system-prompt-file ${JSON.stringify(join(CHECKOUT, "coordinator.md"))}`,
    `"Coordinator started. Run \\\`remy status\\\`, then post a short hello to each working workspace."`,
  ].join(" ");
  if (tmux("new-session", "-d", "-s", name, "-x", "200", "-y", "50", cmd).status !== 0) die("tmux didn't start");
  saveRun({ ...run, tmux: name });
  // Claude Code asks to trust the run's folder ("No, exit" is the default) and to confirm development channels:
  // answer each once, since the screen may not have redrawn by the next look.
  const log = join(HOME, "daemon.log");
  const from = readFileSync(log, "utf8").length;
  const answered = new Set<string>();
  const ready = await until(90, () => {
    const pane = tmux("capture-pane", "-p", "-t", name).stdout ?? "";
    if (/Yes, I trust this folder/.test(pane) && !answered.has("trust")) {
      answered.add("trust");
      tmux("send-keys", "-t", name, "Down");
      tmux("send-keys", "-t", name, "Enter");
    } else if (/I am using this for local development/.test(pane) && !answered.has("channels")) {
      answered.add("channels");
      tmux("send-keys", "-t", name, "Enter");
    }
    return readFileSync(log, "utf8").slice(from).includes("link: coordinator connected");
  });
  if (!ready) die(`the coordinator didn't connect; \`tmux attach -t ${name}\` to see why`);
  console.log(
    `✓ coordinator ${name} connected; watch it with \`tmux attach -t ${name}\` or \`cmux tmux attach ${name}\``,
  );
}

/** Is this run worth driving? */
async function doctor() {
  const run = mustRun();
  const ok = (good: boolean, what: string) => console.log(`${good ? "✓" : "✗"} ${what}`);
  ok(alive(run.daemonPid), `daemon ${run.daemonPid} is running`);
  ok(existsSync(join(HOME, "daemon.sock")), `its socket is in ${HOME}`);
  const r = remy("doctor");
  ok(r.status === 0, "remy doctor passes for workspace verify");
  if (r.status !== 0) console.log(r.stdout + r.stderr);
  if (run.tmux) ok(tmux("has-session", "-t", run.tmux).status === 0, `coordinator ${run.tmux} is running`);
  ok(readLock()?.run === RUN, "this run holds the verification lock");
}

/** Post as the user: to the bot's DM, or with --channel to #remy-verify; --thread replies in a thread. */
async function say(args: string[]) {
  const run = mustRun();
  const thread = flag("thread", args);
  const inChannel = args.includes("--channel");
  const text = args.filter((x) => x !== "--channel").join(" ");
  const channel = inChannel ? (await accounts(true)).channel : run.dm;
  if (!channel) die(`no #${CHANNEL}`);
  const r = await slack(tokens().user, "chat.postMessage", { channel, text, thread_ts: thread });
  console.log(`${channel} ${r.ts}`);
}

/** Every message in a channel since `oldest`, thread replies included: history alone returns top-level messages only. */
async function dmWithThreads(token: string, channel: string, oldest: string): Promise<any[]> {
  const top: any[] = (await slack(token, "conversations.history", { channel, oldest, limit: 200 })).messages;
  const all = new Map<string, any>(top.map((m) => [m.ts, m]));
  for (const m of top.filter((m) => m.reply_count))
    for (const r of (await slack(token, "conversations.replies", { channel, ts: m.ts, limit: 200 })).messages)
      all.set(r.ts, r);
  return [...all.values()];
}

/** What the bot posted after --after (default: the run's start), oldest first; --wait-for waits for a match. */
async function replies(args: string[]) {
  const run = mustRun();
  const after = flag("after", args) ?? run.since;
  const thread = flag("thread", args);
  const channel = flag("in", args) ?? run.dm;
  const want = flag("wait-for", args);
  const seconds = Number(flag("timeout", args) ?? 120);
  const read = async () => {
    const t = tokens().user;
    const all = new Map<string, any>();
    // The coordinator often answers in a thread, under an older message too: read every thread of this run.
    const msgs = thread
      ? (await slack(t, "conversations.replies", { channel, ts: thread, oldest: after, limit: 200 })).messages
      : await dmWithThreads(t, channel, run.since);
    for (const m of msgs) if (Number(m.ts) > Number(after)) all.set(m.ts, m);
    return [...all.values()]
      .filter((m) => m.user === run.bot || (m.bot_id && m.user !== run.user))
      .sort((x, y) => Number(x.ts) - Number(y.ts));
  };
  const got = want
    ? await until(seconds, async () => {
        const ms = await read();
        return ms.some((m) => new RegExp(want, "i").test(m.text)) ? ms : undefined;
      })
    : await read();
  for (const m of got ?? (await read()))
    console.log(
      `--- ${m.ts}${m.thread_ts && m.thread_ts !== m.ts ? ` (in thread ${m.thread_ts})` : ""}${m.edited ? " (edited)" : ""}\n${m.text}`,
    );
  if (want && !got) die(`nothing matching /${want}/ within ${seconds}s`);
}

/** The reactions on one message: `reactions <channel> <ts>`. */
async function reactions(args: string[]) {
  const [channel, ts] = args;
  if (!channel || !ts) die("usage: reactions <channel> <ts>");
  const r = await slack(tokens().user, "reactions.get", { channel, timestamp: ts });
  for (const x of r.message?.reactions ?? []) console.log(`:${x.name}: ${x.count} (${x.users.join(", ")})`);
}

/** The pinned "waiting on you" message, as Slack shows it now. */
async function pinned() {
  const run = mustRun();
  const state = existsSync(join(HOME, "queue.json")) ? JSON.parse(readFileSync(join(HOME, "queue.json"), "utf8")) : {};
  const id: string | undefined = state.verify?.id;
  if (!id) die("no waiting-list message yet");
  const ref = id.replace(/^slack:/, "").split("|")[0]!;
  const ts = ref.split("/").pop()!;
  const r = await slack(tokens().user, "conversations.history", {
    channel: run.dm,
    latest: ts,
    oldest: ts,
    inclusive: true,
    limit: 1,
  });
  console.log(`--- ${ts}\n${r.messages[0]?.text ?? "(gone)"}`);
}

/** Save what proves the step: the DM so far, the daemon's log, and the coordinator's screen, under evidence/<run id>/<name>. */
async function snap(args: string[]) {
  const run = mustRun();
  const name = args[0] ?? "snap";
  const dir = join(EVIDENCE, run.id, name);
  mkdirSync(dir, { recursive: true });
  const dm = (await dmWithThreads(tokens().user, run.dm, run.since))
    .sort((x, y) => Number(x.ts) - Number(y.ts))
    .map(
      (m) =>
        `[${m.ts}] ${m.user === run.user ? "you" : "remy"}: ${m.text}${m.thread_ts && m.thread_ts !== m.ts ? ` (in thread ${m.thread_ts})` : ""}`,
    );
  writeFileSync(join(dir, "dm.txt"), `${dm.join("\n")}\n`);
  if (existsSync(join(HOME, "daemon.log"))) cpSync(join(HOME, "daemon.log"), join(dir, "daemon.log"));
  if (run.tmux)
    writeFileSync(join(dir, "coordinator.txt"), tmux("capture-pane", "-p", "-S", "-200", "-t", run.tmux).stdout ?? "");
  console.log(dir);
}

/** The agents this run started, by the id `remy spawn` recorded; those in T3 go with their project. */
function removeAgents() {
  const file = join(HOME, "spawned.json");
  const spawned = Object.entries<any>(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
  for (const [name, s] of spawned.filter(([, s]) => !s.t3)) {
    spawnSync("claude", ["stop", s.id ?? name], { env: baseEnv });
    spawnSync("claude", ["rm", s.id ?? name], { env: baseEnv });
  }
  const inT3 = spawned.map(([, s]) => s.t3).filter(Boolean);
  const fixture = join(REPOS, "fixture");
  if (inT3.length) spawnSync("t3", ["project", "remove", fixture, "--force"], { env: t3Env });
  for (const t of inT3) if (t.cwd) spawnSync("git", ["worktree", "remove", "--force", t.cwd], { cwd: fixture });
}

/** Stop what this run started and remove its state; the evidence stays. */
async function cleanup() {
  const run = readRun();
  if (run) {
    await snap(["final"]).catch(() => undefined);
    if (run.tmux) tmux("kill-session", "-t", run.tmux);
    removeAgents();
    remy("daemon", "stop");
    // It writes its last log line as it exits: wait for that, or it recreates the folder removed below.
    if (!(await until(10, () => !alive(run.daemonPid)))) process.kill(run.daemonPid!, "SIGTERM");
  }
  for (const d of [HOME, REPOS, STATE]) rmSync(d, { recursive: true, force: true });
  // The lock of this run, unless the launch running this cleanup holds it.
  const lock = readLock();
  if (lock?.run === RUN && lock.pid !== process.pid) rmSync(LOCK, { force: true });
  console.log(`✓ cleaned up; evidence: ${run ? join(EVIDENCE, run.id) : EVIDENCE}`);
}

const [cmd = "help", ...args] = process.argv.slice(2);
const commands: Record<string, (a: string[]) => Promise<unknown>> = {
  accounts: () => accounts(),
  launch,
  coordinator: async () => {
    const run = mustRun();
    if (run.tmux && tmux("has-session", "-t", run.tmux).status === 0) die(`the coordinator runs: ${run.tmux}`);
    await coordinator(run);
  },
  doctor: () => doctor(),
  say,
  replies,
  pinned: () => pinned(),
  reactions,
  snap,
  cleanup: () => cleanup(),
  env: async () => console.log(`export REMY_DIR=${HOME}`),
};
if (!commands[cmd]) {
  console.log(`usage: bun .claude/skills/verify-remy/harness.ts <command>
  accounts                          check the Slack accounts setup.sh created
  launch [--coordinator] [--t3]     start this checkout's daemon (and coordinator) against Remy Verify; --t3: agents in T3
  coordinator                       start the coordinator for a run launched without one
  doctor                            is this run worth driving?
  say [--channel] [--thread ts] <text>   post as you, in the bot's DM or #${CHANNEL}
  replies [--after ts] [--thread ts --in channel] [--wait-for regex] [--timeout s]
  pinned                            the waiting-list message as Slack shows it
  reactions <channel> <ts>          the reactions on a message
  snap <name>                       save the DM, daemon log and coordinator screen as evidence
  cleanup                           stop everything this run started; keep the evidence
  env                               the REMY_DIR to run \`bun src/cli.ts …\` against this run`);
  process.exit(cmd === "help" ? 0 : 1);
}
await commands[cmd]!(args);
