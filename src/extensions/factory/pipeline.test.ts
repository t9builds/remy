import { describe, expect, test } from "bun:test";
import {
  action,
  agent,
  defineFactory,
  type Factory,
  gate,
  type Level,
  levelOf,
  lowerLevel,
  validate,
  wait,
} from "../../sdk/factory";
import {
  advance,
  type Build,
  type Env,
  gateBlockers,
  mergeability,
  type PrDetail,
  type Report,
  type Run,
  YES,
} from "./pipeline";

const URL = "https://github.com/acme-corp/api/pull/7";

/** ADR-0004's example pipeline. */
const ADR: Factory = defineFactory({
  autonomy: "deploy-prod",
  environments: {
    dev: { detector: "cloudbuild", project: "acme-dev" },
    prod: { detector: "command", check: "./deployed.sh {sha}", deploy: "./deploy.sh {sha}" },
  },
  steps: [
    agent("review", { skill: "/review", fresh: true, repeat: "until-clean", maxRounds: 3 }),
    gate("merge", { maxLines: 400, protect: ["migrations/**"] }),
    action("merge"),
    wait("deploy", { env: "dev", detector: "cloudbuild" }),
    agent("verify-dev", { skill: "/verify", env: "dev" }),
    agent("release-check", { skill: "/release-check", onHold: "ask-human" }),
    action("deploy", { env: "prod" }),
    wait("deploy", { env: "prod" }),
    agent("verify-prod", { skill: "/verify", env: "prod", onFail: "notify-author" }),
    action("notify"),
  ],
});

const detail = (over: Partial<PrDetail> = {}): PrDetail => ({
  state: "OPEN",
  draft: false,
  review: "",
  ci: "pass",
  failing: [],
  head: "aaa",
  lines: 40,
  files: ["src/a.ts"],
  allFiles: true,
  ...over,
});

function newRun(): Run {
  return {
    pr: URL,
    number: 7,
    title: "Fix login",
    repo: "acme-corp/api",
    repoDir: "/r/api",
    branch: "fix-login",
    session: "basil",
    workspace: "work",
    head: "aaa",
    step: 0,
    round: 1,
    stage: "running",
    since: 0,
    stepSince: 0,
    reports: [],
    approved: [],
  };
}

/** A world where gh, gcloud, deploy scripts and claude answer from fields the test sets. */
function world() {
  const w = {
    t: 1_000_000,
    pr: detail(),
    builds: new Map<string, Build>(),
    reports: [] as Report[],
    status: new Map<string, string>(),
    spawned: [] as { name: string; step: string; prompt: string }[],
    closed: [] as string[],
    merges: [] as string[],
    deploys: [] as string[],
    asked: [] as string[],
    notices: [] as string[],
    /** What the person who reported the problem was told. */
    toReporter: [] as string[],
    slots: true,
    /** Other PRs by URL, e.g. the one below in a stack; any other URL is `pr`. */
    prs: new Map<string, PrDetail>(),
    runs: [] as Run[],
    /** The newest agent reports on its step, at the PR's current head. */
    report(verdict: Report["verdict"], summary = "ok") {
      const a = w.spawned.at(-1)!;
      w.t += 1000;
      w.reports.push({ pr: URL, at: w.t, step: a.step, verdict, summary, head: w.pr.head });
    },
  };
  const env: Env = {
    now: () => w.t,
    pr: async (url) => ({ ...(w.prs.get(url) ?? w.pr) }),
    merge: async (_url, head, method) => {
      w.merges.push(`${head} ${method}`);
      w.pr = { ...w.pr, state: "MERGED", mergeSha: "mmm" };
      return { ok: true, out: "" };
    },
    deployed: async (sha, e) => w.builds.get(`${sha}:${e.detector}`) ?? { status: "running" },
    deploy: async (sha, e) => (w.deploys.push(`${e.deploy} ${sha}`), { ok: true, out: "" }),
    canStartAgent: () => w.slots,
    spawn: async (_run, step, prompt) => {
      const name = `agent${w.spawned.length + 1}`;
      w.spawned.push({ name, step: step.name, prompt });
      w.status.set(name, "busy");
      return { name, id: name };
    },
    agentStatus: async (a) => w.status.get(a.name),
    close: async (a) => void (w.closed.push(a.name), w.status.delete(a.name)),
    reports: () => w.reports,
    ask: (_run, q) => void w.asked.push(q),
    notify: async (_run, text) => void w.notices.push(text),
    tellReporter: async (_run, text) => void w.toReporter.push(text),
    runs: () => w.runs,
  };
  return { w, env };
}

const go = (run: Run, env: Env, f: Factory = ADR, level: Level = "deploy-prod") => advance(run, f, level, env);
const at = (run: Run, f: Factory = ADR) =>
  `${run.stage}:${f.steps[run.step] ? `${f.steps[run.step]!.kind} ${f.steps[run.step]!.name}` : "end"}`;

describe("the ADR-0004 pipeline", () => {
  test("from review to verified on production", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    expect(at(run)).toBe("agent:agent review");
    expect(w.spawned[0]!.prompt).toStartWith("/review");
    expect(w.spawned[0]!.prompt).toContain(`remy report review pass --pr ${URL}`);
    expect(w.spawned[0]!.prompt).toContain("gh pr checkout 7 --detach");

    w.report("pass", "tests pass, nothing wrong");
    await go(run, env);
    // Gate, merge, then waiting for the dev deploy of the merge commit.
    expect(w.closed).toEqual(["agent1"]);
    expect(w.merges).toEqual(["aaa squash"]);
    expect(run.mergeSha).toBe("mmm");
    expect(at(run)).toBe("running:wait deploy");

    w.builds.set("mmm:cloudbuild", { status: "success", id: "b1" });
    await go(run, env);
    expect(at(run)).toBe("agent:agent verify-dev");
    expect(w.spawned[1]!.prompt).toContain("deployed to dev as mmm");
    expect(w.spawned[1]!.prompt).toContain("Don't write code");
    expect(w.spawned[1]!.prompt).not.toContain(" fixed --pr");

    w.report("pass", "login works on dev");
    await go(run, env);
    expect(at(run)).toBe("agent:agent release-check");
    w.report("pass", "small, well tested");
    await go(run, env);
    expect(w.deploys).toEqual(["./deploy.sh {sha} mmm"]);
    expect(at(run)).toBe("running:wait deploy");

    w.builds.set("mmm:command", { status: "success" });
    await go(run, env);
    expect(at(run)).toBe("agent:agent verify-prod");
    w.report("pass", "works on prod");
    await go(run, env);
    expect(run.stage).toBe("done");
    // Each verdict goes to the author's thread as it comes.
    expect(w.notices).toEqual([
      `✅ review passed on *#7 Fix login*: tests pass, nothing wrong\n${URL}`,
      `✅ verify-dev passed on *#7 Fix login*: login works on dev\n${URL}`,
      `✅ release-check passed on *#7 Fix login*: small, well tested\n${URL}`,
      `✅ verify-prod passed on *#7 Fix login*: works on prod\n${URL}`,
      `✅ *#7 Fix login* is through the factory: works on prod\n${URL}`,
    ]);
    expect(w.asked).toEqual([]);
  });

  describe("telling whoever reported the problem in Slack (ADR-0024)", () => {
    const FLAG = "--for-reporter";
    /** The newest agent passes, with a message for the reporter. */
    const pass = (w: ReturnType<typeof world>["w"], forReporter?: string) => {
      w.report("pass");
      w.reports.at(-1)!.forReporter = forReporter;
    };
    /** A run at verify-dev, its change live on dev. */
    async function onDev(slackTask?: string) {
      const { w, env } = world();
      const run = { ...newRun(), slackTask };
      w.builds.set("mmm:cloudbuild", { status: "success" });
      w.builds.set("mmm:command", { status: "success" });
      await go(run, env);
      expect(w.spawned.at(-1)!.prompt).not.toContain(FLAG);
      pass(w, "reviewed, so nobody can use it yet");
      await go(run, env);
      expect(at(run)).toBe("agent:agent verify-dev");
      return { w, env, run };
    }

    test("each environment's check may write it, and Remy posts it when the check passes", async () => {
      const { w, env, run } = await onDev("C1-17");
      expect(w.spawned.at(-1)!.prompt).toContain(FLAG);
      pass(w, "Login timed out <!here>. It works again.");
      await go(run, env);
      expect(w.toReporter).toEqual(["✅ Done and checked on dev: Login timed out <\u200b!here>. It works again."]);
      // The release check isn't on an environment.
      expect(w.spawned.at(-1)!.prompt).not.toContain(FLAG);
      pass(w);
      await go(run, env);
      expect(at(run)).toBe("agent:agent verify-prod");
      pass(w, "Login works again.");
      await go(run, env);
      expect(w.toReporter[1]).toBe("✅ Done and checked on prod: Login works again.");
    });

    test("nothing is posted when the agent wrote nothing, failed, or no Slack thread is behind the change", async () => {
      const silent = await onDev("C1-17");
      pass(silent.w);
      await go(silent.run, silent.env);
      expect(silent.w.toReporter).toEqual([]);

      const failed = await onDev("C1-17");
      failed.w.report("fail", "still times out");
      failed.w.reports.at(-1)!.forReporter = "It works again.";
      await go(failed.run, failed.env);
      expect(failed.w.toReporter).toEqual([]);

      const own = await onDev();
      expect(own.w.spawned.at(-1)!.prompt).not.toContain(FLAG);
      pass(own.w, "It works again.");
      await go(own.run, own.env);
      expect(own.w.toReporter).toEqual([]);
    });

    test("a post that fails doesn't redo the check", async () => {
      const { w, env, run } = await onDev("C1-17");
      pass(w, "It works again.");
      await go(run, { ...env, tellReporter: async () => Promise.reject(new Error("channel_not_found")) });
      expect(at(run)).toBe("agent:agent release-check");
    });

    test("a second check on the same environment has nothing new to tell", async () => {
      const f = defineFactory({
        ...ADR,
        steps: [
          action("merge"),
          agent("verify-dev", { skill: "/verify", env: "dev" }),
          agent("smoke-dev", { skill: "/smoke", env: "dev" }),
        ],
      });
      const { w, env } = world();
      const run = { ...newRun(), slackTask: "C1-17" };
      await go(run, env, f);
      pass(w, "It works again.");
      await go(run, env, f);
      expect(at(run, f)).toBe("agent:agent smoke-dev");
      expect(w.spawned.at(-1)!.prompt).not.toContain(FLAG);
      pass(w, "It works again.");
      await go(run, env, f);
      expect(w.toReporter).toHaveLength(1);
    });
  });

  test("a verdict summary can't ping a channel", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("pass", "ask <!channel> and <@U123>");
    await go(run, env);
    expect(w.notices[0]).toBe(`✅ review passed on *#7 Fix login*: ask <\u200b!channel> and <\u200b@U123>\n${URL}`);
  });

  test("fixes get a fresh agent once CI is green on the new head, up to maxRounds", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("fixed", "added a missing null check");
    await go(run, env);
    expect(run.stage).toBe("awaiting-fix");
    expect(w.spawned).toHaveLength(1);
    w.pr = detail({ head: "bbb", ci: "pending" });
    await go(run, env);
    expect(w.spawned).toHaveLength(1);
    w.pr = detail({ head: "bbb" });
    await go(run, env);
    expect(w.spawned.map((s) => s.name)).toEqual(["agent1", "agent2"]);
    expect(w.spawned[1]!.prompt).toContain("round 2 of at most 3");
    w.report("fixed", "again");
    w.pr = detail({ head: "ccc" });
    await go(run, env);
    await go(run, env);
    w.report("fixed", "and again");
    await go(run, env);
    expect(w.notices[0]).toBe(`🔧 review fixed what it found on *#7 Fix login*: added a missing null check\n${URL}`);
    // The last round's fixes still get a fresh check.
    expect(run.stage).toBe("awaiting-fix");
  });

  /** A review whose 3 rounds each pushed fixes, now in the final check round on the fixed head. */
  async function finalCheck() {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    for (const head of ["bbb", "ccc", "ddd"]) {
      w.report("fixed", `fixed for ${head}`);
      await go(run, env);
      w.pr = detail({ head });
      await go(run, env);
    }
    return { w, env, run };
  }

  test("after the last round's fixes, a final round checks them", async () => {
    const { w, run } = await finalCheck();
    expect(at(run)).toBe("agent:agent review");
    expect(w.spawned).toHaveLength(4);
    expect(w.spawned[2]!.prompt).toContain("round 3 of at most 3");
    expect(w.spawned[2]!.prompt).toContain("a fresh agent checks again");
    expect(w.spawned[3]!.prompt).toContain("round 4, the final check after 3 rounds of fixes");
    expect(w.spawned[3]!.prompt).not.toContain("a fresh agent checks again");
    expect(w.spawned[3]!.prompt).toContain("a person decides instead of another round");
  });

  test("a final check that passes goes on to the next step", async () => {
    const { w, env, run } = await finalCheck();
    w.report("pass", "the fixes hold");
    await go(run, env);
    expect(w.merges).toEqual(["ddd squash"]);
  });

  test("a final check that still fixes holds for a person, with no further round", async () => {
    const { w, env, run } = await finalCheck();
    w.report("fixed", "one more");
    w.pr = detail({ head: "eee" });
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("review still fixing after 3 rounds and a final check: one more");
    expect(w.spawned).toHaveLength(4);
    // A retry starts the step over with all its rounds.
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await go(run, env);
    expect(run.round).toBe(1);
    expect(w.spawned[4]!.prompt).toContain("round 1 of at most 3");
  });

  test("a final check that fails goes to the fixer as any failure does", async () => {
    const { w, env, run } = await finalCheck();
    w.report("fail", "the fix broke login");
    await go(run, env);
    expect(run.stage).toBe("fixing");
    expect(w.spawned.at(-1)!.step).toBe("fix");
  });

  test("new commits after the review send the PR back to it", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("pass");
    w.pr = detail({ head: "bbb" });
    await go(run, env);
    expect(w.merges).toEqual([]);
    expect(at(run)).toBe("agent:agent review");
    expect(w.spawned).toHaveLength(2);
  });

  test("a pass that names no commit, as a late one from another machine, is checked again before the merge", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("pass");
    w.reports.at(-1)!.head = undefined;
    await go(run, env);
    expect(w.merges).toEqual([]);
    expect(at(run)).toBe("agent:agent review");
    expect(w.spawned).toHaveLength(2);
  });

  test("a gate holds what it must not let through", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.pr = detail({ files: ["src/a.ts", "migrations/0042_users.py"] });
    w.report("pass");
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("gate merge: touches protected migrations/0042_users.py");
    expect(w.merges).toEqual([]);
    // The user merges it themselves: the run carries on with what comes after the merge.
    w.pr = detail({ state: "MERGED", mergeSha: "mmm", files: ["migrations/0042_users.py"] });
    await go(run, env);
    expect(at(run)).toBe("running:wait deploy");
  });

  test("a release check that holds asks a person", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 5, mergeSha: "mmm" });
    await go(run, env);
    w.report("fail", "touches billing; wants a human look");
    await go(run, env);
    expect(run.stage).toBe("asking");
    expect(w.asked).toEqual([
      "release-check for #7 Fix login says: touches billing; wants a human look. Go on anyway? Reply yes, or no to stop here.",
    ]);
    run.ask!.answer = "no, wait for Monday";
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(w.deploys).toEqual([]);
  });

  test("a failed production check goes to the author at once, with an offer to fix", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 8, mergeSha: "mmm1234" });
    await go(run, env);
    w.report("fail", "500 on /login");
    await go(run, env);
    expect(run.urgent).toBeTrue();
    expect(w.notices).toEqual([`🔴 *#7 Fix login* failed verify-prod (live as mmm1234): 500 on /login\n${URL}`]);
    expect(w.asked).toEqual(["Start an agent on a fix for #7? Reply yes."]);
  });

  test("a step that fails after the merge holds the run (no branch to fix) and says so in the author's thread", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 4, mergeSha: "mmm" });
    await go(run, env);
    w.report("fail", "login is broken");
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("verify-dev: login is broken");
    expect(w.notices).toEqual([
      `🛑 verify-dev failed; the factory holds it on *#7 Fix login*: login is broken\n${URL}`,
    ]);
  });

  describe("an unanswered question", () => {
    const DAY = 24 * 60 * 60_000;

    test("a fix offer expires after 3 days and the run ends", async () => {
      const { w, env } = world();
      const run = newRun();
      Object.assign(run, { step: 8, mergeSha: "mmm" });
      await go(run, env);
      w.report("fail", "500 on /login");
      await go(run, env);
      expect(run.stage).toBe("asking");
      expect(run.ask!.purpose).toBe("fix");
      w.t += 3 * DAY - 1000;
      await go(run, env);
      expect(run.stage).toBe("asking");
      w.t += 2000;
      await go(run, env);
      expect(run.stage).toBe("done");
      expect(run.reason).toBe("no answer to the fix offer in 3 days");
      expect(run.ask).toBeUndefined();
    });

    test("a yes before the expiry still ends the run as before", async () => {
      const { w, env } = world();
      const run = newRun();
      Object.assign(run, { step: 8, mergeSha: "mmm" });
      await go(run, env);
      w.report("fail", "500 on /login");
      await go(run, env);
      w.t += 2 * DAY;
      run.ask!.answer = "yes";
      await go(run, env);
      expect(run.stage).toBe("done");
      expect(run.reason).toBe("a fix was started");
    });

    test("a run that expired stays done on later ticks", async () => {
      const { w, env } = world();
      const run = newRun();
      Object.assign(run, { step: 8, mergeSha: "mmm" });
      await go(run, env);
      w.report("fail", "500 on /login");
      await go(run, env);
      w.t += 4 * DAY;
      await go(run, env);
      expect(run.stage).toBe("done");
      await go(run, env);
      expect(run.stage).toBe("done");
      expect(run.reason).toBe("no answer to the fix offer in 3 days");
    });

    test("an answer set after 3 days but before the next tick still counts", async () => {
      const { w, env } = world();
      const run = newRun();
      Object.assign(run, { step: 8, mergeSha: "mmm" });
      await go(run, env);
      w.report("fail", "500 on /login");
      await go(run, env);
      w.t += 4 * DAY;
      run.ask!.answer = "yes";
      await go(run, env);
      expect(run.stage).toBe("done");
      expect(run.reason).toBe("a fix was started");
    });

    test("an empty answer is no answer: the offer still expires", async () => {
      const { w, env } = world();
      const run = newRun();
      Object.assign(run, { step: 8, mergeSha: "mmm" });
      await go(run, env);
      w.report("fail", "500 on /login");
      await go(run, env);
      run.ask!.answer = "";
      w.t += 4 * DAY;
      await go(run, env);
      expect(run.stage).toBe("done");
      expect(run.reason).toBe("no answer to the fix offer in 3 days");
    });

    test("an approval or a continue question waits however long it takes", async () => {
      const { w, env } = world();
      const run = newRun();
      await go(run, env, ADR, "verify");
      w.report("pass", "all good");
      await go(run, env, ADR, "verify");
      expect(run.ask!.purpose).toBe("approve");
      w.t += 30 * DAY;
      await go(run, env, ADR, "verify");
      expect(run.stage).toBe("asking");

      const second = newRun();
      Object.assign(second, { step: 5, mergeSha: "mmm" });
      await go(second, env);
      w.report("fail", "touches billing");
      await go(second, env);
      expect(second.ask!.purpose).toBe("continue");
      w.t += 30 * DAY;
      await go(second, env);
      expect(second.stage).toBe("asking");
    });
  });

  test("a failure that asks or alerts posts only its own message", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 5, mergeSha: "mmm" });
    await go(run, env);
    w.report("fail", "touches billing");
    await go(run, env);
    expect(run.stage).toBe("asking");
    expect(w.notices).toEqual([]);
  });

  test("a verdict post that fails doesn't re-run the step", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 4, mergeSha: "mmm" });
    await go(run, { ...env, notify: async () => Promise.reject(new Error("slack is down")) });
    w.report("pass", "works on dev");
    await go(run, { ...env, notify: async () => Promise.reject(new Error("slack is down")) });
    expect(at(run)).toBe("agent:agent release-check");
    expect(run.reports).toHaveLength(1);
    expect(w.spawned.map((s) => s.step)).toEqual(["verify-dev", "release-check"]);
  });

  test("an agent that stops without reporting holds the run until a retry", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.status.set("agent1", "idle");
    w.t += 4 * 60_000;
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("review (agent1) stopped without reporting");
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await go(run, env);
    expect(w.spawned).toHaveLength(2);
    expect(run.stage).toBe("agent");
  });

  test("no agent starts while the limit on agents at once is reached", async () => {
    const { w, env } = world();
    w.slots = false;
    const run = newRun();
    await go(run, env);
    expect(w.spawned).toEqual([]);
    expect(run.stage).toBe("running");
  });

  test("a failed deploy is held", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmm" });
    w.builds.set("mmm:cloudbuild", { status: "failed", id: "b9", detail: "failure" });
    await go(run, env);
    expect(run.reason).toBe("the dev deploy of mmm failed (b9): failure");
  });

  const AUTH =
    "ERROR: (gcloud.builds.list) There was a problem refreshing your current auth tokens: Reauthentication failed.";

  test("an expired gcloud login holds the deploy wait at once, saying Remy couldn't check", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmmmmmmm" });
    w.builds.set("mmmmmmmm:cloudbuild", { status: "error", detail: AUTH });
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("couldn't check the dev deploy of mmmmmmm: gcloud needs a login; run `gcloud auth login`");
  });

  test("gcloud with no active account holds the deploy wait at once", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmmmmmmm" });
    w.builds.set("mmmmmmmm:cloudbuild", {
      status: "error",
      detail: "ERROR: (gcloud.builds.list) You do not currently have an active account selected.",
    });
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("couldn't check the dev deploy of mmmmmmm: gcloud needs a login; run `gcloud auth login`");
  });

  test("gcloud with no valid credentials holds the deploy wait at once", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmmmmmmm" });
    w.builds.set("mmmmmmmm:cloudbuild", {
      status: "error",
      detail:
        "ERROR: (gcloud.builds.list) Your current active account [you@example.com] does not have any valid credentials",
    });
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("couldn't check the dev deploy of mmmmmmm: gcloud needs a login; run `gcloud auth login`");
  });

  test("a deploy that never shows up holds after the timeout saying there is no deploy", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmm" });
    w.builds.set("mmm:cloudbuild", { status: "none" });
    await go(run, env);
    expect(run.stage).toBe("running");
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("no dev deploy of mmm after 60 min");
  });

  test("another check error waits out the timeout, then holds saying Remy couldn't check", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmm" });
    w.builds.set("mmm:cloudbuild", { status: "error", detail: "ERROR: network unreachable" });
    await go(run, env);
    expect(run.stage).toBe("running");
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe(`couldn't check the dev deploy of mmm after 60 min (ERROR: network unreachable)`);
  });

  test("a retry after a check error carries on from the deploy wait", async () => {
    const { w, env } = world();
    const run = newRun();
    Object.assign(run, { step: 3, mergeSha: "mmm" });
    w.builds.set("mmm:cloudbuild", { status: "error", detail: AUTH });
    await go(run, env);
    expect(run.stage).toBe("held");
    w.builds.set("mmm:cloudbuild", { status: "success" });
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await go(run, env);
    expect(run.stage).not.toBe("held");
    expect(run.step).toBeGreaterThan(3);
  });
});

/** Remy's own shape: everything is checked before the merge. */
const PRE: Factory = defineFactory({
  autonomy: "merge",
  steps: [
    agent("review", { skill: "/review", repeat: "until-clean", maxRounds: 3 }),
    agent("verify", { skill: "/verify" }),
    gate("merge"),
    action("merge"),
  ],
});

describe("the fixer (ADR-0010)", () => {
  const pre = (run: Run, env: Env, f: Factory = PRE) => advance(run, f, "merge", env);

  test("a failed verify goes to the fixer, and its fix goes through the pipeline again from the review", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("pass", "nothing wrong");
    await pre(run, env);
    expect(at(run, PRE)).toBe("agent:agent verify");
    w.report("fail", "login returns 500");
    await pre(run, env);
    expect(run.stage).toBe("fixing");
    expect(run.reason).toBe("verify failed: login returns 500");
    expect(w.spawned.map((s) => s.step)).toEqual(["review", "verify", "fix"]);
    const prompt = w.spawned[2]!.prompt;
    expect(prompt).toStartWith("/remy:fix");
    expect(prompt).toContain("fix 1 of at most 3");
    expect(prompt).toContain("What failed: verify failed: login returns 500.");
    expect(prompt).toContain("git push origin HEAD:fix-login");
    expect(prompt).toContain(`remy report fix fixed --pr ${URL}`);
    expect(w.notices.at(-1)).toBe(
      `🛠️ verify failed on *#7 Fix login*: login returns 500; a fixer is on it (1 of 3)\n${URL}`,
    );

    w.report("fixed", "the session cookie was read before it was set; added a test");
    await pre(run, env);
    expect(at(run, PRE)).toBe("awaiting-fix:agent review");
    w.pr = detail({ head: "bbb" });
    await pre(run, env);
    expect(at(run, PRE)).toBe("agent:agent review");
    expect(run.head).toBe("bbb");
    w.report("pass");
    await pre(run, env);
    w.report("pass", "login works");
    await pre(run, env);
    expect(w.merges).toEqual(["bbb squash"]);
    expect(w.asked).toEqual([]);
  });

  test("red CI goes to the fixer with the failing checks, and holds once fixes keep failing", async () => {
    const { w, env } = world();
    const f = defineFactory({ ...PRE, fixer: { maxRounds: 2 } });
    const run = newRun();
    await pre(run, env, f);
    w.report("pass");
    await pre(run, env, f);
    w.report("pass");
    w.pr = detail({ ci: "fail", failing: ["unit-tests", "lint"] });
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    expect(run.reason).toBe("CI fails: unit-tests, lint");
    expect(w.spawned.at(-1)!.prompt).toContain("fix 1 of at most 2");

    w.report("fixed", "a test relied on the clock");
    await pre(run, env, f);
    w.pr = detail({ head: "bbb", ci: "fail", failing: ["unit-tests"] });
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    expect(run.reason).toBe("CI fails after the fixer's fixes: unit-tests");
    w.report("fixed", "another clock");
    await pre(run, env, f);
    w.pr = detail({ head: "ccc", ci: "fail", failing: ["unit-tests"] });
    await pre(run, env, f);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("CI fails after the fixer's fixes: unit-tests (after 2 fixes)");
    expect(w.notices.at(-1)).toBe(
      `🛑 CI fails after the fixer's fixes on *#7 Fix login*: unit-tests; the factory holds it after 2 fixes\n${URL}`,
    );
    // A retry gives the fixer its rounds back.
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await pre(run, env, f);
    expect(run.fixes).toBe(0);
  });

  test("CI that fails after a review's fixes goes to the fixer", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fixed", "null check");
    await pre(run, env);
    w.pr = detail({ head: "bbb", ci: "fail", failing: ["typecheck"] });
    await pre(run, env);
    expect(run.stage).toBe("fixing");
    expect(run.reason).toBe("CI fails after review's fixes: typecheck");
  });

  test("a fix that needs a judgment call holds the run for a person", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fail", "drops the users table");
    await pre(run, env);
    expect(run.reason).toBe("review failed: drops the users table");
    w.report("fail", "the migration can't be rolled back; which data to keep is a product call");
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("fix: the migration can't be rolled back; which data to keep is a product call");
    expect(w.notices.at(-1)).toBe(
      `🛑 fix failed; the factory holds it on *#7 Fix login*: the migration can't be rolled back; which data to keep is a product call\n${URL}`,
    );
  });

  test("a fixer that finds nothing to change sends the run back without waiting for a new head", async () => {
    const { w, env } = world();
    const f = defineFactory({ steps: [wait("ci"), agent("review", { skill: "/review" }), action("merge")] });
    const run = newRun();
    w.pr = detail({ ci: "fail", failing: ["e2e"] });
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    w.pr = detail({ ci: "pending" });
    w.report("pass", "e2e timed out on the runner; re-ran it");
    await pre(run, env, f);
    expect(at(run, f)).toBe("running:wait ci");
    w.pr = detail();
    await pre(run, env, f);
    expect(at(run, f)).toBe("agent:agent review");
  });

  test("with the fixer off, or a step on hold, a failure waits for a person", async () => {
    for (const f of [
      defineFactory({ ...PRE, fixer: false }),
      defineFactory({ ...PRE, steps: [agent("review", { skill: "/review", onFail: "hold" }), ...PRE.steps.slice(1)] }),
    ]) {
      const { w, env } = world();
      const run = newRun();
      await pre(run, env, f);
      w.report("fail", "broken");
      await pre(run, env, f);
      expect(run.stage).toBe("held");
      expect(run.reason).toBe("review: broken");
      expect(w.spawned).toHaveLength(1);
    }
    const { w, env } = world();
    const run = newRun();
    w.pr = detail({ ci: "fail" });
    const f = defineFactory({ fixer: false, steps: [wait("ci"), action("merge")] });
    await pre(run, env, f);
    expect(run.reason).toBe("CI fails");
    expect(w.spawned).toEqual([]);
  });

  test("no fixer starts while the limit on agents at once is reached", async () => {
    const { w, env } = world();
    const f = defineFactory({ steps: [wait("ci"), action("merge")] });
    const run = newRun();
    w.slots = false;
    w.pr = detail({ ci: "fail" });
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    expect(w.spawned).toEqual([]);
    w.slots = true;
    await pre(run, env, f);
    expect(w.spawned.map((s) => s.step)).toEqual(["fix"]);
  });

  test("a pipeline can't name a step after the fixer", () => {
    expect(validate({ steps: [agent("fix", { skill: "/x" })] })).toEqual([
      'step 1 (agent fix): "fix" is the fixer\'s name',
    ]);
    expect(validate({ fixer: false, steps: [agent("fix", { skill: "/x" })] })).toEqual([]);
  });

  test("an agent step's onFail must be one of the known values", () => {
    const bad = (onFail: unknown) => validate({ steps: [agent("review", { skill: "/x", onFail } as never)] });
    expect(bad("ask")).toEqual(['step 1 (agent review): onFail is "fix", "hold", "ask-human" or "notify-author"']);
    expect(bad("Hold")).toHaveLength(1);
    for (const ok of ["fix", "hold", "ask-human", "notify-author", undefined]) expect(bad(ok)).toEqual([]);
  });

  test("a fixer that works past its timeout holds the run", async () => {
    const { w, env } = world();
    const f = defineFactory({ ...PRE, fixer: { timeoutMinutes: 10 } });
    const run = newRun();
    await pre(run, env, f);
    w.report("fail", "broken");
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    w.t += 9 * 60_000;
    await pre(run, env, f);
    expect(run.stage).toBe("fixing");
    w.t += 2 * 60_000;
    await pre(run, env, f);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("fix (agent2) has worked for over 10 min without reporting");
  });

  test("a fixer that stops without reporting holds the run after the grace period", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fail", "broken");
    await pre(run, env);
    expect(run.stage).toBe("fixing");
    w.status.set("agent2", "idle");
    w.t += 2 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("fixing");
    w.t += 2 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("fix (agent2) stopped without reporting");
  });

  test("a fixer that says it pushed, but the PR didn't change, holds the run after a wait", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fail", "broken");
    await pre(run, env);
    w.report("fixed", "changed it");
    await pre(run, env);
    expect(run.stage).toBe("awaiting-fix");
    w.t += 29 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("awaiting-fix");
    w.t += 2 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("the fixer said it pushed fixes, but the PR didn't change");
  });

  test("the fixer's config is checked", () => {
    const steps = [agent("review", { skill: "/x" })];
    const errors = (fixer: unknown) => validate({ fixer, steps } as Factory);
    expect(errors(undefined)).toEqual([]);
    expect(errors(false)).toEqual([]);
    expect(errors({})).toEqual([]);
    expect(errors({ skill: "/my:fix", instructions: "run it", maxRounds: 2, timeoutMinutes: 0.5 })).toEqual([]);
    expect(errors(true)).toEqual(["fixer: an object, or false to turn it off"]);
    for (const maxRounds of [Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY, "3"])
      expect(errors({ maxRounds })).toEqual([
        "fixer: maxRounds is a whole number of at least 1 (false turns the fixer off)",
      ]);
    for (const timeoutMinutes of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY])
      expect(errors({ timeoutMinutes })).toEqual(["fixer: timeoutMinutes is a number above 0"]);
    expect(errors({ skill: "" })).toEqual(["fixer: skill is a skill name, like /remy:fix"]);
    expect(errors({ instructions: 3 })).toEqual(["fixer: instructions is text"]);
  });

  test("a gate whose only blocker is red CI goes to the fixer; with another blocker it holds", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("pass");
    await pre(run, env);
    w.report("pass");
    w.pr = detail({ ci: "fail", failing: ["unit-tests", "lint"] });
    await pre(run, env);
    expect(at(run, PRE)).toBe("fixing:gate merge");
    expect(run.reason).toBe("CI fails: unit-tests, lint");
    expect(w.spawned.map((s) => s.step)).toEqual(["review", "verify", "fix"]);

    // A draft is a person's call, and fixing CI first wouldn't change it.
    const other = world();
    const held = newRun();
    await pre(held, other.env);
    other.w.report("pass");
    await pre(held, other.env);
    other.w.report("pass");
    other.w.pr = detail({ draft: true, ci: "fail", failing: ["lint"] });
    await pre(held, other.env);
    expect(held.stage).toBe("held");
    expect(held.reason).toBe("gate merge: it's a draft; CI fails");
    expect(other.w.spawned.map((s) => s.step)).toEqual(["review", "verify"]);
  });
});

describe("conflicts with the base (ADR-0015)", () => {
  const pre = (run: Run, env: Env, f: Factory = PRE) => advance(run, f, "merge", env);
  const CONFLICT = { mergeable: "CONFLICTING", mergeState: "DIRTY", base: "main" } as const;
  const steps = (w: ReturnType<typeof world>["w"]) => w.spawned.map((s) => s.step);

  test("GitHub's mergeable and mergeStateStatus say whether a PR conflicts; UNKNOWN until GitHub works it out", () => {
    expect(mergeability(detail({ mergeable: "CONFLICTING" }))).toBe("conflict");
    expect(mergeability(detail({ mergeable: "MERGEABLE", mergeState: "DIRTY" }))).toBe("conflict");
    expect(mergeability(detail({ mergeable: "UNKNOWN" }))).toBe("unknown");
    expect(mergeability(detail({ mergeable: "MERGEABLE", mergeState: "UNKNOWN" }))).toBe("unknown");
    expect(mergeability(detail({ mergeable: "MERGEABLE", mergeState: "BEHIND" }))).toBe("clean");
    expect(mergeability(detail({ mergeable: "MERGEABLE", mergeState: "CLEAN" }))).toBe("clean");
    expect(mergeability(detail())).toBe("clean");
  });

  test("a PR that conflicts goes to the resolver before its review, and the resolution runs the pipeline again", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(at(run, PRE)).toBe("resolving:agent review");
    expect(steps(w)).toEqual(["resolve"]);
    const prompt = w.spawned[0]!.prompt;
    expect(prompt).toStartWith("/remy:resolve");
    expect(prompt).toContain("It conflicts with its base `main`");
    expect(prompt).toContain("Merge `origin/main` into it");
    expect(prompt).toContain("Don't rebase or force-push.");
    expect(prompt).toContain(`remy report resolve fixed --pr ${URL}`);
    expect(w.notices).toEqual([
      `🔀 *#7 Fix login* conflicts with \`main\`; a resolver brings it up to date (1 of 3)\n${URL}`,
    ]);

    w.report("fixed", "merged main; kept both validations");
    await pre(run, env);
    expect(run.stage).toBe("awaiting-fix");
    w.pr = detail({ head: "bbb", base: "main", mergeable: "MERGEABLE", mergeState: "CLEAN" });
    await pre(run, env);
    expect(at(run, PRE)).toBe("agent:agent review");
    expect(steps(w)).toEqual(["resolve", "review"]);
  });

  test("a PR merged by hand while the resolver works closes the resolver and ends the run", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    expect(w.closed).toEqual([]);
    w.pr = { ...w.pr, state: "MERGED", mergeSha: "mmm" };
    // The resolver is still working and never reports.
    await pre(run, env);
    expect(run.stage).not.toBe("resolving");
    expect(w.closed).toEqual(["agent1"]);
    expect(steps(w)).toEqual(["resolve"]);
  });

  test("a PR closed by hand while the resolver works closes the resolver and ends the run", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    w.pr = { ...w.pr, state: "CLOSED" };
    await pre(run, env);
    expect(run.stage).toBe("done");
    expect(w.closed).toEqual(["agent1"]);
  });

  test("a conflict found at the gate is resolved instead of waiting for CI that never runs", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("pass");
    await pre(run, env);
    w.pr = detail({ ...CONFLICT, ci: "pending" });
    w.report("pass");
    await pre(run, env);
    expect(at(run, PRE)).toBe("resolving:gate merge");
    expect(steps(w)).toEqual(["review", "verify", "resolve"]);
    expect(w.merges).toEqual([]);
  });

  test("new commits that conflict after an agent's fixes go to the resolver, not a wait for CI", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fixed", "null check");
    await pre(run, env);
    w.pr = detail({ ...CONFLICT, head: "bbb", ci: "pending" });
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    expect(steps(w)).toEqual(["review", "resolve"]);
  });

  test("the gate and the merge wait while GitHub's answer is UNKNOWN", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("pass");
    await pre(run, env);
    w.pr = detail({ mergeable: "UNKNOWN", mergeState: "UNKNOWN" });
    w.report("pass");
    await pre(run, env);
    expect(at(run, PRE)).toBe("running:gate merge");
    expect(run.reason).toBe("waits for GitHub to work out whether it merges cleanly");
    expect(w.merges).toEqual([]);
    w.pr = detail({ mergeable: "MERGEABLE", mergeState: "CLEAN" });
    await pre(run, env);
    expect(w.merges).toEqual(["aaa squash"]);
  });

  test("an UNKNOWN that lasts past 15 minutes holds the gate; a brief one after a long CI wait doesn't", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("pass");
    await pre(run, env);
    w.pr = detail({ ci: "pending" });
    w.report("pass");
    await pre(run, env);
    expect(at(run, PRE)).toBe("running:gate merge");
    // CI took two hours: the wait on GitHub starts only with its own UNKNOWN.
    w.t += 2 * 60 * 60_000;
    w.pr = detail({ mergeable: "UNKNOWN" });
    await pre(run, env);
    expect(at(run, PRE)).toBe("running:gate merge");
    w.t += 60_000;
    w.pr = detail({ mergeable: "MERGEABLE", mergeState: "CLEAN" });
    await pre(run, env);
    expect(w.merges).toEqual(["aaa squash"]);

    const stuck = world();
    const run2 = newRun();
    await pre(run2, stuck.env);
    stuck.w.report("pass");
    await pre(run2, stuck.env);
    stuck.w.pr = detail({ mergeable: "UNKNOWN" });
    stuck.w.report("pass");
    await pre(run2, stuck.env);
    stuck.w.t += 16 * 60_000;
    await pre(run2, stuck.env);
    expect(run2.stage).toBe("held");
    expect(run2.reason).toBe("GitHub hasn't worked out whether it merges cleanly after 15 min");
    expect(stuck.w.merges).toEqual([]);
  });

  test("a resolver that waits on GitHub's UNKNOWN past 15 minutes holds the run", async () => {
    const { w, env } = world();
    const run = newRun();
    run.earlier = [{ name: "old", id: "old" }];
    w.status.set("old", "busy");
    w.pr = detail(CONFLICT);
    await pre(run, env);
    w.status.delete("old");
    w.pr = detail({ mergeable: "UNKNOWN" });
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    expect(run.reason).toBe("waits for GitHub to work out whether it merges cleanly");
    w.t += 16 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toContain("hasn't worked out whether it merges cleanly");
    expect(w.spawned).toEqual([]);
  });

  test("the merge-strategy resolver re-syncs by merging the moved branch in, never by rebasing", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    const prompt = w.spawned[0]!.prompt;
    expect(prompt).toContain("`git merge origin/fix-login`");
    expect(prompt).not.toContain("rebase --onto");
    expect(prompt).toContain("After three rejected tries, stop and report `fail`");
  });

  test("a resolver that says it pushed, but the PR didn't change, holds the run naming the resolver", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    w.report("fixed", "merged main");
    await pre(run, env);
    expect(run.stage).toBe("awaiting-fix");
    w.t += 31 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("the resolver said it pushed fixes, but the PR didn't change");
  });

  test("no resolver starts while the limit on agents at once is reached", async () => {
    const { w, env } = world();
    const run = newRun();
    run.earlier = [{ name: "old", id: "old" }];
    w.status.set("old", "busy");
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    w.status.delete("old");
    w.slots = false;
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    expect(w.spawned).toEqual([]);
    w.slots = true;
    await pre(run, env);
    expect(steps(w)).toEqual(["resolve"]);
  });

  test("a PR closed before the resolver would start ends the run without a resolver", async () => {
    const { w, env } = world();
    const run = newRun();
    run.earlier = [{ name: "old", id: "old" }];
    w.status.set("old", "busy");
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    w.status.delete("old");
    w.slots = false;
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    w.pr = { ...w.pr, state: "CLOSED" };
    await pre(run, env);
    expect(run.stage).toBe("done");
    expect(w.spawned).toEqual([]);
  });

  test("a resolver waits for GitHub's answer, and isn't started once the conflict is gone", async () => {
    const { w, env } = world();
    const run = newRun();
    run.earlier = [{ name: "old", id: "old" }];
    w.status.set("old", "busy");
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    w.status.delete("old");
    w.pr = detail({ mergeable: "UNKNOWN" });
    await pre(run, env);
    expect(w.spawned).toEqual([]);
    // Someone merged the base in meanwhile: the run carries on with the step it was on.
    w.pr = detail({ head: "bbb", mergeable: "MERGEABLE" });
    await pre(run, env);
    expect(at(run, PRE)).toBe("agent:agent review");
    expect(steps(w)).toEqual(["review"]);
  });

  test("a conflict that clears before a resolver starts is no resolution; one a resolver was started on is", async () => {
    const { w, env } = world();
    const run = newRun();
    /** A look at the PR while it conflicts, then one once it doesn't, with no agent free to take the review. */
    const conflictsThenClears = async () => {
      w.slots = true;
      w.pr = detail(CONFLICT);
      await pre(run, env);
      expect(run.stage).toBe("resolving");
      run.agent = undefined; // as when it stopped on a usage limit, if it was started
      w.slots = false;
      w.pr = detail();
      await pre(run, env);
      expect(run.stage).toBe("running");
    };
    /** An earlier agent still works on the PR, so no resolver starts. */
    const earlierAgentWorks = () => {
      run.earlier = [{ name: "old", id: "old" }];
      w.status.set("old", "busy");
    };
    earlierAgentWorks();
    for (let i = 0; i < 4; i++) await conflictsThenClears();
    expect(steps(w)).toEqual([]);
    expect(run.resolves).toBe(0);

    w.status.delete("old");
    await conflictsThenClears();
    expect(steps(w)).toEqual(["resolve"]);
    expect(run.resolves).toBe(1);

    // The resolver that ran counts for its own conflict only, not for the next one.
    earlierAgentWorks();
    await conflictsThenClears();
    expect(steps(w)).toEqual(["resolve"]);
    expect(run.resolves).toBe(1);
  });

  test("a conflict found at wait(ci) goes to the resolver while CI is pending", async () => {
    const waiting = world();
    const f = defineFactory({ steps: [wait("ci"), agent("review", { skill: "/review" }), action("merge")] });
    const run = newRun();
    waiting.w.pr = detail({ ...CONFLICT, ci: "pending" });
    await pre(run, waiting.env, f);
    expect(run.stage).toBe("resolving");
    expect(steps(waiting.w)).toEqual(["resolve"]);
  });

  test("red CI on a conflicting PR goes to the resolver, not the fixer", async () => {
    const fixer = world();
    const fixing: Run = { ...newRun(), stage: "fixing" };
    fixer.w.pr = detail({ ...CONFLICT, ci: "fail", failing: ["e2e"] });
    await pre(fixing, fixer.env);
    expect(fixing.stage).toBe("resolving");
    expect(steps(fixer.w)).toEqual(["resolve"]);
  });

  test("a conflict found at the merge action goes to the resolver, and no merge is attempted", async () => {
    const merging = world();
    const merge = newRun();
    merge.step = 3;
    merging.w.pr = detail(CONFLICT);
    await pre(merge, merging.env);
    expect(merge.stage).toBe("resolving");
    expect(merging.w.merges).toEqual([]);
  });

  test("a resolver that is started again after a usage limit is the same resolution: no new round, no new notice", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.resolves).toBe(1);
    expect(w.notices).toHaveLength(1);
    // The usage-limit handler drops the agent and leaves the stage as it was.
    run.agent = undefined;
    await pre(run, env);
    expect(steps(w)).toEqual(["resolve", "resolve"]);
    expect(run.resolves).toBe(1);
    expect(w.notices).toHaveLength(1);
  });

  test("no resolver starts while an earlier agent of the run still works on the PR", async () => {
    const { w, env } = world();
    // The retry lets the stuck agent go and the run closes it; here the close does not take, so it still works.
    env.close = async () => {};
    const run = newRun();
    await pre(run, env);
    // The review works past its timeout: the run holds, but its agent is still busy and may still push.
    w.t += 61 * 60_000;
    await pre(run, env);
    expect(run.stage).toBe("held");
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(run.stage).toBe("resolving");
    expect(run.reason).toBe("conflicts with `main`; waits for agent1 to stop working on it");
    expect(steps(w)).toEqual(["review"]);
    w.status.set("agent1", "waiting");
    await pre(run, env);
    expect(steps(w)).toEqual(["review"]);
    w.status.set("agent1", "idle");
    await pre(run, env);
    expect(steps(w)).toEqual(["review", "resolve"]);
  });

  test("an agent that is gone is forgotten", async () => {
    const { w, env } = world();
    const run = newRun();
    run.earlier = [{ name: "old", id: "old" }];
    w.pr = detail(CONFLICT);
    await pre(run, env);
    expect(steps(w)).toEqual(["resolve"]);
    expect(run.earlier).toEqual([]);
  });

  describe("a stack: #8 on fix-login-base, #7 on top of it", () => {
    const LOWER = "https://github.com/acme-corp/api/pull/8";
    const lowerRun = (stage: Run["stage"] = "agent"): Run => ({
      ...newRun(),
      pr: LOWER,
      number: 8,
      branch: "fix-login-base",
      stage,
    });
    const STACKED = { ...CONFLICT, base: "fix-login-base" } as const;

    test("the lowest PR that conflicts is resolved first", async () => {
      const { w, env } = world();
      const run = newRun();
      w.runs = [run, lowerRun()];
      w.pr = detail(STACKED);
      w.prs.set(LOWER, detail({ ...CONFLICT, head: "lll" }));
      await pre(run, env);
      expect(run.stage).toBe("resolving");
      expect(run.reason).toBe("conflicts with `fix-login-base`; waits for #8 below it to be brought up to date first");
      expect(w.spawned).toEqual([]);
      // #8 is being resolved: #7 still waits.
      w.runs = [run, lowerRun("resolving")];
      await pre(run, env);
      expect(w.spawned).toEqual([]);
      // #8 merges cleanly again; #7 is checked again and brought up to date on #8's new head.
      w.runs = [run, lowerRun("awaiting-fix")];
      w.prs.set(LOWER, detail({ head: "lll2", mergeable: "MERGEABLE" }));
      await pre(run, env);
      expect(steps(w)).toEqual(["resolve"]);
      expect(w.spawned[0]!.prompt).toContain("Merge `origin/fix-login-base` into it");
    });

    test("a resolver waits for the PR below while it is being resolved, however its detail reads", async () => {
      const { w, env } = world();
      const run = newRun();
      w.runs = [run, lowerRun("resolving")];
      w.pr = detail(STACKED);
      w.prs.set(LOWER, detail({ mergeable: "MERGEABLE" }));
      await pre(run, env);
      expect(run.stage).toBe("resolving");
      expect(run.reason).toBe("conflicts with `fix-login-base`; waits for #8 below it to be brought up to date first");
      expect(w.spawned).toEqual([]);
    });

    test("a PR below that isn't in the factory, or is held, doesn't hold up the one above", async () => {
      for (const runs of [[], [lowerRun("held")]]) {
        const { w, env } = world();
        const run = newRun();
        w.runs = [run, ...runs];
        w.pr = detail(STACKED);
        w.prs.set(LOWER, detail(CONFLICT));
        await pre(run, env);
        expect(steps(w)).toEqual(["resolve"]);
      }
    });

    test("a conflict flag the resolver found stale on the PR below doesn't hold up the one above", async () => {
      const { w, env } = world();
      const run = newRun();
      w.runs = [run, { ...lowerRun(), upToDate: "lll..b1" }];
      w.pr = detail({ ...STACKED, baseHead: "lll" });
      w.prs.set(LOWER, detail({ mergeable: "UNKNOWN", head: "lll" }));
      await pre(run, env);
      expect(w.spawned).toEqual([]);
      // The trunk moved under #8, so its conflict may be real.
      w.prs.set(LOWER, detail({ ...CONFLICT, head: "lll", baseHead: "b2" }));
      await pre(run, env);
      expect(w.spawned).toEqual([]);
      w.prs.set(LOWER, detail({ ...CONFLICT, head: "lll", baseHead: "b1" }));
      await pre(run, env);
      expect(steps(w)).toEqual(["resolve"]);
    });

    test("after the PR below changes, the one above is checked again before it merges", async () => {
      const { w, env } = world();
      const run = newRun();
      w.runs = [run, lowerRun()];
      w.pr = detail({ base: "fix-login-base", mergeable: "MERGEABLE" });
      await pre(run, env);
      w.report("pass");
      await pre(run, env);
      // A fix pushed to #8 leaves GitHub working out #7 again: no merge on the old answer.
      w.pr = detail({ base: "fix-login-base", mergeable: "UNKNOWN" });
      w.report("pass");
      await pre(run, env);
      expect(w.merges).toEqual([]);
      w.pr = detail(STACKED);
      w.prs.set(LOWER, detail({ head: "lll2", mergeable: "MERGEABLE" }));
      await pre(run, env);
      expect(at(run, PRE)).toBe("resolving:gate merge");
      expect(steps(w)).toEqual(["review", "verify", "resolve"]);
    });
  });

  test("with strategy rebase, the resolver rebases and pushes with a lease on the head it saw", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env, { ...PRE, conflicts: { strategy: "rebase", instructions: "Run make check." } });
    const prompt = w.spawned[0]!.prompt;
    expect(prompt).toStartWith("/remy:resolve Run make check.");
    expect(prompt).toContain("Rebase it onto `origin/main`");
    expect(prompt).toContain("git push --force-with-lease=fix-login:aaa origin HEAD:fix-login");
    expect(prompt).not.toContain("Merge `origin/main`");
  });

  test("a conflict that needs a product decision holds the run with the resolver's question", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    w.report("fail", "main caps discounts at 50% and this PR allows 100%: which applies?");
    await pre(run, env);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe(
      "conflicts with `main` need your call: main caps discounts at 50% and this PR allows 100%: which applies?",
    );
  });

  test("resolutions are bounded by maxRounds, and a retry gives them back", async () => {
    const { w, env } = world();
    const run = newRun();
    const f = { ...PRE, conflicts: { maxRounds: 1 } };
    w.pr = detail(CONFLICT);
    await pre(run, env, f);
    w.report("fixed", "merged main");
    await pre(run, env, f);
    w.pr = detail({ ...CONFLICT, head: "bbb" });
    await pre(run, env, f);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("conflicts with `main` (after 1 resolutions)");
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await pre(run, env, f);
    expect(steps(w)).toEqual(["resolve", "resolve"]);
  });

  test("a resolver that finds nothing to resolve sends the run back to its step", async () => {
    const { w, env } = world();
    const run = newRun();
    w.pr = detail(CONFLICT);
    await pre(run, env);
    w.pr = detail();
    w.report("pass", "main was reverted; no conflict left");
    await pre(run, env);
    expect(at(run, PRE)).toBe("agent:agent review");
  });

  describe("GitHub's conflict flag on a head the resolver found up to date", () => {
    /** GitHub says it conflicts; the resolver finds the branch already has the base's tip and reports pass. */
    async function stalePass() {
      const { w, env } = world();
      const run = newRun();
      w.pr = detail({ ...CONFLICT, baseHead: "b1" });
      await pre(run, env);
      w.report("pass", "already up to date with main");
      await pre(run, env);
      return { w, env, run };
    }

    test("is not sent to the resolver again: the step goes on", async () => {
      const { w, env, run } = await stalePass();
      expect(at(run, PRE)).toBe("agent:agent review");
      expect(steps(w)).toEqual(["resolve", "review"]);
      expect(run.resolves).toBe(0);
      w.report("pass");
      await pre(run, env);
      expect(steps(w)).toEqual(["resolve", "review", "verify"]);
      // The gate still reads GitHub's flag, and a person decides.
      w.report("pass");
      await pre(run, env);
      expect(run.stage).toBe("held");
      expect(run.reason).toBe("gate merge: it conflicts with `main`");
      expect(w.merges).toEqual([]);
    });

    test("a conflict on a new head still goes to the resolver", async () => {
      const { w, env, run } = await stalePass();
      w.report("fixed", "renamed it");
      await pre(run, env);
      w.pr = detail({ ...CONFLICT, head: "bbb", baseHead: "b1" });
      await pre(run, env);
      expect(at(run, PRE)).toBe("resolving:agent review");
      expect(steps(w)).toEqual(["resolve", "review", "resolve"]);
    });

    test("a conflict after the base moved still goes to the resolver", async () => {
      const { w, env, run } = await stalePass();
      w.pr = detail({ ...CONFLICT, baseHead: "b2" });
      w.report("pass");
      await pre(run, env);
      expect(steps(w)).toEqual(["resolve", "review", "resolve"]);
    });

    test("a base or head that moves while the resolver works goes to another resolver", async () => {
      for (const moved of [{ baseHead: "b2" }, { baseHead: "b1", head: "bbb" }]) {
        const { w, env } = world();
        const run = newRun();
        w.pr = detail({ ...CONFLICT, baseHead: "b1" });
        await pre(run, env);
        w.pr = detail({ ...CONFLICT, ...moved });
        w.report("pass", "up to date with b1");
        await pre(run, env);
        expect(steps(w)).toEqual(["resolve", "resolve"]);
        expect(run.upToDate).toBe("aaa..b1");
      }
    });

    test("with the base's tip unknown, a pass is never recorded, and the run holds after maxRounds resolutions", async () => {
      const { w, env } = world();
      const run = newRun();
      w.pr = detail(CONFLICT);
      await pre(run, env);
      for (let i = 0; i < 3; i++) {
        w.report("pass", "already up to date");
        await pre(run, env);
      }
      expect(steps(w)).toEqual(["resolve", "resolve", "resolve"]);
      expect(run.upToDate).toBeUndefined();
      expect(run.stage).toBe("held");
      expect(run.reason).toBe("conflicts with `main` (after 3 resolutions)");
    });

    test("after one failed read of the base's tip, the same commits still start no second resolver", async () => {
      const { w, env } = world();
      const run = { ...newRun(), upToDate: "aaa..b1" };
      const read = env.pr;
      let looks = 0;
      env.pr = async (url) => ({ ...(await read(url))!, baseHead: looks++ ? "b1" : undefined });
      w.pr = detail(CONFLICT);
      await pre(run, env);
      expect(w.notices).toHaveLength(1); // it did enter `resolving`
      expect(at(run, PRE)).toBe("agent:agent review");
      expect(steps(w)).toEqual(["review"]);
      expect(run.resolves).toBe(0);
    });

    test("the merge holds on it, and nothing is merged", async () => {
      const { w, env } = world();
      const run = { ...newRun(), step: 3, upToDate: "aaa..b1" };
      w.pr = detail({ ...CONFLICT, baseHead: "b1" });
      await pre(run, env);
      expect(run.stage).toBe("held");
      expect(run.reason).toBe("merge: it conflicts with `main`");
      expect(w.merges).toEqual([]);
      expect(w.spawned).toEqual([]);
    });

    test("a review that fixes 3 times on a PR flagged throughout still gets its final check", async () => {
      const { w, env, run } = await stalePass();
      for (const head of ["bbb", "ccc", "ddd"]) {
        w.report("fixed", `fixed for ${head}`);
        w.pr = detail({ ...CONFLICT, head, baseHead: "b1" });
        await pre(run, env);
        await pre(run, env);
        expect(w.spawned.at(-1)!.step).toBe("resolve");
        w.report("pass", "already up to date");
        await pre(run, env);
      }
      expect(at(run, PRE)).toBe("agent:agent review");
      expect(w.spawned.at(-1)!.prompt).toContain("round 4, the final check");
    });

    /** A review's fix, flagged as conflicting, that the resolver has just started on. */
    async function flaggedFix() {
      const { w, env } = world();
      const run = newRun();
      await pre(run, env);
      w.report("fixed", "null check");
      await pre(run, env);
      w.pr = detail({ ...CONFLICT, head: "bbb", baseHead: "b1", ci: "pending" });
      await pre(run, env);
      expect(steps(w)).toEqual(["review", "resolve"]);
      return { w, env, run };
    }

    test("a fix that was up to date still waits for its CI before the next agent", async () => {
      const { w, env, run } = await flaggedFix();
      w.report("pass", "already up to date");
      await pre(run, env);
      expect(run.stage).toBe("awaiting-fix");
      // However long CI takes: the fix is known to be on the PR.
      w.t += 31 * 60_000;
      await pre(run, env);
      expect(run.stage).toBe("awaiting-fix");
      w.pr = { ...w.pr, ci: "pass" };
      await pre(run, env);
      expect(steps(w)).toEqual(["review", "resolve", "review"]);
      // The next fix is waited for as usual: the PR has to change first.
      w.report("fixed", "again");
      await pre(run, env);
      await pre(run, env);
      expect(run.stage).toBe("awaiting-fix");
      expect(w.spawned).toHaveLength(3);
    });

    test("a fix the resolver did resolve is waited for on its new head, not resolved again on the old one", async () => {
      const { w, env, run } = await flaggedFix();
      w.report("fixed", "merged main");
      // GitHub still shows the old head for a moment.
      await pre(run, env);
      await pre(run, env);
      expect(run.stage).toBe("awaiting-fix");
      expect(steps(w)).toEqual(["review", "resolve"]);
    });

    test("a fix that was up to date but fails CI goes to the fixer", async () => {
      const { w, env, run } = await flaggedFix();
      w.pr = { ...w.pr, ci: "fail", failing: ["e2e"] };
      w.report("pass", "already up to date");
      await pre(run, env);
      expect(steps(w)).toEqual(["review", "resolve", "fix"]);
      expect(run.reason).toBe("CI fails after review's fixes: e2e");
    });

    test("a fix someone brought up to date before the resolver started still waits for its CI", async () => {
      const { w, env } = world();
      const run = newRun();
      await pre(run, env);
      w.report("fixed", "null check");
      await pre(run, env);
      w.slots = false;
      w.pr = detail({ ...CONFLICT, head: "bbb", ci: "pending" });
      await pre(run, env);
      expect(run.stage).toBe("resolving");
      w.slots = true;
      w.pr = detail({ head: "ccc", ci: "pending" });
      await pre(run, env);
      expect(run.stage).toBe("awaiting-fix");
      expect(steps(w)).toEqual(["review"]);
      w.pr = { ...w.pr, ci: "pass" };
      await pre(run, env);
      expect(steps(w)).toEqual(["review", "review"]);
    });
  });

  test("with conflicts: false, nothing resolves and the gate holds the PR", async () => {
    const { w, env } = world();
    const run = newRun();
    const f = { ...PRE, conflicts: false as const };
    w.pr = detail(CONFLICT);
    await pre(run, env, f);
    w.report("pass");
    await pre(run, env, f);
    w.report("pass");
    await pre(run, env, f);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("gate merge: it conflicts with `main`");
    expect(steps(w)).toEqual(["review", "verify"]);
  });

  test("an agent whose push is rejected because the branch moved re-syncs and pushes again, never forcing", async () => {
    const { w, env } = world();
    const run = newRun();
    await pre(run, env);
    w.report("fail", "a bug");
    await pre(run, env);
    const [review, fixer] = w.spawned;
    expect(fixer!.step).toBe("fix");
    for (const a of [review!, fixer!]) {
      expect(a.prompt).toContain("If the push is rejected because the branch moved, never force it");
      expect(a.prompt).toContain("`git fetch origin fix-login`");
      expect(a.prompt).toContain("git rebase --onto origin/fix-login <the head you noted> HEAD");
      expect(a.prompt).toContain("git rev-parse HEAD");
      expect(a.prompt).toContain("if your commits include a merge commit, don't rebase");
      expect(a.prompt).toContain("`git merge origin/fix-login`");
      expect(a.prompt).toContain("After three rejected tries, stop and report `fail`");
    }
    // After the merge there is nothing to push.
    const after = world();
    const merged = newRun();
    Object.assign(merged, { step: 4, mergeSha: "mmm" });
    await go(merged, after.env);
    expect(after.w.spawned[0]!.prompt).not.toContain("push is rejected");
  });

  test("the resolver's config is checked, and no step may take its name", () => {
    const steps = [agent("review", { skill: "/x" })];
    const errors = (conflicts: unknown) => validate({ conflicts, steps } as Factory);
    expect(errors(undefined)).toEqual([]);
    expect(errors(false)).toEqual([]);
    expect(errors({ strategy: "rebase", skill: "/our:resolve", maxRounds: 2, timeoutMinutes: 30 })).toEqual([]);
    expect(errors(true)).toEqual(["conflicts: an object, or false to turn it off"]);
    expect(errors({ strategy: "squash" })).toEqual(['conflicts: strategy is "merge" or "rebase"']);
    expect(errors({ maxRounds: 0 })).toEqual([
      "conflicts: maxRounds is a whole number of at least 1 (false turns resolving off)",
    ]);
    expect(errors({ skill: " " })).toEqual(["conflicts: skill is a skill name, like /remy:resolve"]);
    expect(validate({ steps: [agent("resolve", { skill: "/x" })] })).toEqual([
      'step 1 (agent resolve): "resolve" is the conflict resolver\'s name',
    ]);
    expect(validate({ conflicts: false, steps: [agent("resolve", { skill: "/x" })] })).toEqual([]);
  });
});

describe("autonomy", () => {
  test("the lower of the repo's and yours applies", () => {
    expect(lowerLevel("deploy-prod", "verify")).toBe("verify");
    expect(lowerLevel("merge", "deploy-dev")).toBe("merge");
    expect(levelOf(action("merge"))).toBe("merge");
    expect(levelOf(action("deploy", { env: "dev" }))).toBe("deploy-dev");
    expect(levelOf(action("deploy", { env: "prod" }))).toBe("deploy-prod");
    expect(levelOf(agent("review", { skill: "/review" }))).toBe("verify");
  });

  test("at verify, Remy asks before it merges, and a yes is the consent", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env, ADR, "verify");
    w.report("pass", "all good");
    await go(run, env, ADR, "verify");
    expect(run.stage).toBe("asking");
    expect(w.asked).toEqual([
      "Merge for #7 Fix login? Last verdict: all good. Reply yes to go ahead (your autonomy stops at verify).",
    ]);
    expect(w.merges).toEqual([]);
    run.ask!.answer = "yes";
    await go(run, env, ADR, "verify");
    expect(w.merges).toEqual(["aaa squash"]);
    expect(at(run)).toBe("running:wait deploy");
  });

  test("a yes covers the commits it was asked about, not ones pushed since", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env, ADR, "verify");
    w.report("pass", "all good");
    await go(run, env, ADR, "verify");
    w.pr = detail({ head: "bbb" });
    run.ask!.answer = "yes";
    await go(run, env, ADR, "verify");
    expect(at(run)).toBe("agent:agent review");
    w.report("pass", "still good");
    await go(run, env, ADR, "verify");
    expect(w.merges).toEqual([]);
    expect(run.stage).toBe("asking");
    expect(w.asked).toHaveLength(2);
  });

  test("only a plain yes is consent", () => {
    for (const yes of ["yes", "Yes!", " ok ", "ship it", "👍", "👍🏽", "✅", ":+1:", "lgtm."])
      expect(YES.test(yes)).toBe(true);
    for (const no of ["no", "go away", "ok but don't", "yes, after the release", "not yet", "👎"])
      expect(YES.test(no)).toBe(false);
  });

  test("at verify, a person merging it themselves is the answer too", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env, ADR, "verify");
    w.report("pass");
    await go(run, env, ADR, "verify");
    w.pr = detail({ state: "MERGED", mergeSha: "mmm" });
    await go(run, env, ADR, "verify");
    expect(w.merges).toEqual([]);
    expect(run.mergeSha).toBe("mmm");
    expect(at(run)).toBe("running:wait deploy");
  });
});

test("gate blockers", () => {
  const g = { maxLines: 100, protect: ["migrations/**", "**/*.sql"] };
  expect(gateBlockers(detail(), g)).toEqual([]);
  expect(gateBlockers(detail({ lines: 101 }), g)).toEqual(["101 changed lines (limit 100)"]);
  expect(gateBlockers(detail({ files: ["db/x.sql"] }), g)).toEqual(["touches protected db/x.sql"]);
  expect(gateBlockers(detail({ allFiles: false }), g)).toEqual(["too many files to check against the protected ones"]);
  expect(gateBlockers(detail({ ci: "fail", draft: true }), g)).toEqual(["it's a draft", "CI fails"]);
  expect(gateBlockers(detail({ ci: "fail" }), { ci: false })).toEqual([]);
});

test("validate reports a broken pipeline", () => {
  expect(validate(ADR)).toEqual([]);
  expect(validate({ steps: [] })).toEqual(["it has no steps"]);
  expect(
    validate({
      autonomy: "everything" as Level,
      steps: [
        agent("a", { skill: "" }),
        agent("a", { skill: "/x" }),
        wait("deploy", { env: "staging" }),
        action("deploy", { env: "prod" }),
        gate("g", { verdicts: ["nope"] }),
      ],
    }),
  ).toEqual([
    'autonomy "everything" isn\'t one of notify, verify, merge, deploy-dev, deploy-prod',
    "step 1 (agent a): needs a skill",
    'step 2 (agent a): another agent step is called "a"',
    'step 3 (wait deploy): no environment "staging" in environments',
    'step 4 (action deploy): no environment "prod" in environments',
    'gate g: no agent step "nope"',
  ]);
});

describe("agents a run lets go of", () => {
  test("a PR merged by hand while an agent is on the step closes that agent", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    expect(w.closed).toEqual([]);
    w.pr = { ...w.pr, state: "MERGED", mergeSha: "mmm" };
    // The agent is still working and never reports.
    await go(run, env);
    expect(w.closed).toEqual(["agent1"]);
    expect(run.agent?.name).not.toBe("agent1");
  });

  test("a PR closed by hand closes the agent too", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.pr = { ...w.pr, state: "CLOSED" };
    await go(run, env);
    expect(run.stage).toBe("done");
    expect(w.closed).toEqual(["agent1"]);
  });

  test("a retry of a run held on a stuck agent closes it", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(w.closed).toEqual([]);
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await go(run, env);
    expect(w.closed).toContain("agent1");
  });

  test("an agent that reported is closed once", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("pass");
    await go(run, env);
    expect(w.closed.filter((n) => n === "agent1")).toEqual(["agent1"]);
  });
});

describe("a step agent in T3", () => {
  const link = "https://t3/1";
  const inT3 = async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    run.agent!.link = link;
    return { w, env, run };
  };

  test("a T3 that doesn't answer isn't an agent that stopped", async () => {
    const { w, env, run } = await inT3();
    w.status.set("agent1", "unreachable");
    w.t += 4 * 60_000;
    await go(run, env);
    expect(run.stage).toBe("agent");
  });

  test("one that failed holds the run, with the way to its thread", async () => {
    const { w, env, run } = await inT3();
    w.status.set("agent1", "failed");
    w.t += 4 * 60_000;
    await go(run, env);
    expect(run.reason).toBe(`review (agent1) stopped without reporting: ${link}`);
  });
});

describe("a verdict that lands after the run stopped waiting for it", () => {
  /** The review agent past its 60 minutes, so the run holds it. */
  async function timedOut() {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.reason).toBe("review (agent1) has worked for over 60 min without reporting");
    return { w, env, run };
  }

  test("a late pass after a timeout is taken and the run goes on", async () => {
    const { w, env, run } = await timedOut();
    w.report("pass", "looks good");
    await go(run, env);
    expect(run.reports.map((r) => r.verdict)).toEqual(["pass"]);
    expect(run.step).toBeGreaterThan(0);
    expect(run.reason).toBeUndefined();
    expect(w.notices[0]).toContain("review passed");
    expect(w.closed).toContain("agent1");
    expect(w.spawned).toHaveLength(1);
  });

  test("a late fixed after the agent stopped waits for the fix like one in time", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.status.set("agent1", "idle");
    w.t += 4 * 60_000;
    await go(run, env);
    expect(run.reason).toBe("review (agent1) stopped without reporting");
    // The agent pushed its fixes, then reported them on the new head.
    w.pr = { ...w.pr, head: "bbb", ci: "pending" };
    w.report("fixed", "renamed it");
    await go(run, env);
    expect(at(run)).toBe("awaiting-fix:agent review");
    expect(run.round).toBe(2);
    expect(w.closed).toContain("agent1");
  });

  test("a late fail goes to the fixer", async () => {
    const { w, env, run } = await timedOut();
    w.report("fail", "the login breaks");
    await go(run, env);
    expect(run.stage).toBe("fixing");
    expect(w.spawned.map((s) => s.step)).toEqual(["review", "fix"]);
  });

  test("a late fail on a step that holds on failure holds it for the failure", async () => {
    const f = defineFactory({ steps: [agent("review", { skill: "/review", onFail: "hold" }), action("merge")] });
    const { w, env } = world();
    const run = newRun();
    await go(run, env, f);
    w.t += 61 * 60_000;
    await go(run, env, f);
    w.report("fail", "the login breaks");
    await go(run, env, f);
    expect(run.stage).toBe("held");
    expect(run.reason).toBe("review: the login breaks");
    expect(w.closed).toContain("agent1");
  });

  test("a report from before the agent started is not taken", async () => {
    const { w, env, run } = await timedOut();
    w.reports.push({ pr: URL, at: run.agent!.startedAt - 1, step: "review", verdict: "pass", head: "aaa" });
    w.t += 1000;
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(run.reports).toEqual([]);
  });

  test("a late pass on another commit than the run's or the PR's is not taken", async () => {
    const { w, env, run } = await timedOut();
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "review", verdict: "pass", head: "old" });
    await go(run, env);
    expect(run.stage).toBe("held");
  });

  test("a late pass on commits pushed since the agent started is not taken", async () => {
    const { w, env, run } = await timedOut();
    w.pr = { ...w.pr, head: "bbb" };
    w.report("pass");
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(w.merges).toEqual([]);
    expect(w.notices).toEqual([]);
  });

  test("a late fail on a head the agent pushed goes to the fixer", async () => {
    const { w, env, run } = await timedOut();
    w.pr = { ...w.pr, head: "bbb" };
    w.report("fail", "the login breaks");
    await go(run, env);
    expect(run.stage).toBe("fixing");
    expect(w.spawned.map((s) => s.step)).toEqual(["review", "fix"]);
  });

  test("a late fixed followed by another push is taken, and the newest head is reviewed", async () => {
    const { w, env, run } = await timedOut();
    w.pr = { ...w.pr, head: "bbb" };
    w.report("fixed", "renamed it");
    w.pr = { ...w.pr, head: "ccc", ci: "pending" };
    await go(run, env);
    expect(at(run)).toBe("awaiting-fix:agent review");
    w.pr = { ...w.pr, ci: "pass" };
    await go(run, env);
    expect(at(run)).toBe("agent:agent review");
    expect(run.head).toBe("ccc");
    expect(w.merges).toEqual([]);
  });

  test("without until-clean, a late fixed vouches for the head it names, someone's push included, as in time", async () => {
    const f = defineFactory({ steps: [agent("review", { skill: "/review" }), gate("merge"), action("merge")] });
    const { w, env } = world();
    const run = newRun();
    await go(run, env, f);
    w.t += 61 * 60_000;
    await go(run, env, f);
    expect(run.reason).toBe("review (agent1) has worked for over 60 min without reporting");
    // Someone pushes while the agent works, so its report names their commit.
    w.pr = { ...w.pr, head: "ccc" };
    w.report("fixed", "renamed it");
    await go(run, env, f);
    expect(w.merges).toEqual(["ccc squash"]);
    expect(w.spawned).toHaveLength(1);
  });

  test("a late pass on the run's commit is taken after the PR moved on, and the new head is reviewed", async () => {
    const { w, env, run } = await timedOut();
    w.report("pass");
    w.pr = { ...w.pr, head: "bbb" };
    await go(run, env);
    expect(run.reports.map((r) => r.head)).toEqual(["aaa"]);
    expect(at(run)).toBe("agent:agent review");
    expect(run.head).toBe("bbb");
    expect(w.merges).toEqual([]);
  });

  test("a late report without a head is taken", async () => {
    const { w, env, run } = await timedOut();
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "review", verdict: "pass" });
    await go(run, env);
    expect(run.reports.map((r) => r.verdict)).toEqual(["pass"]);
  });

  test("a late pass on the run's commit is taken when the PR can't be looked up", async () => {
    const { w, env, run } = await timedOut();
    w.report("pass");
    await go(run, { ...env, pr: async () => undefined });
    expect(run.reports.map((r) => r.verdict)).toEqual(["pass"]);
  });

  test("a late fail on a PR closed meanwhile is not taken", async () => {
    const { w, env, run } = await timedOut();
    w.pr = { ...w.pr, state: "CLOSED" };
    w.report("fail", "the login breaks");
    await go(run, env);
    expect(run.stage).toBe("held");
    expect(w.notices).toEqual([]);
  });

  test("a late fail on a PR merged by hand is not taken in a pipeline without a merge step", async () => {
    const f = defineFactory({ steps: [agent("review", { skill: "/review" }), action("notify")] });
    const { w, env } = world();
    const run = newRun();
    await go(run, env, f);
    w.t += 61 * 60_000;
    await go(run, env, f);
    w.pr = { ...w.pr, state: "MERGED", mergeSha: "mmm" };
    w.report("fail", "the login breaks");
    await go(run, env, f);
    expect(run.stage).toBe("held");
    expect(w.notices).toEqual([]);
  });

  test("a merge by hand wins over a late fail, and a later step's late pass is taken after it", async () => {
    const { w, env, run } = await timedOut();
    // Merged with a commit the run never saw, so its head stays behind the PR's.
    w.pr = { ...w.pr, head: "bbb", state: "MERGED", mergeSha: "mmm" };
    w.reports.push({ pr: URL, at: w.t, step: "review", verdict: "fail", head: "aaa" });
    await go(run, env);
    expect(at(run)).toBe("running:wait deploy");
    expect(w.notices).toEqual([]);

    w.builds.set("mmm:cloudbuild", { status: "success" });
    await go(run, env);
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.reason).toBe("verify-dev (agent2) has worked for over 60 min without reporting");
    w.report("pass");
    await go(run, env);
    expect(at(run)).toBe("agent:agent release-check");
  });

  test("a run held on its fixer's timeout is not moved by a report on the current step", async () => {
    const { w, env } = world();
    const run = newRun();
    await go(run, env);
    w.report("fail", "the login breaks");
    await go(run, env);
    w.t += 61 * 60_000;
    await go(run, env);
    expect(run.reason).toBe("fix (agent2) has worked for over 60 min without reporting");
    w.reports.push({ pr: URL, at: w.t, step: "review", verdict: "pass", head: "aaa" });
    await go(run, env);
    expect(run.stage).toBe("held");
  });

  test("a report on another step is not taken", async () => {
    const { w, env, run } = await timedOut();
    w.t += 1000;
    w.reports.push({ pr: URL, at: w.t, step: "verify-dev", verdict: "pass", head: "aaa" });
    await go(run, env);
    expect(run.stage).toBe("held");
  });

  test.each(["CI fails: build", "review (agent1) needs your call"])(
    "a run held for another reason is not moved by a report: %s",
    async (reason) => {
      const { w, env } = world();
      const run = newRun();
      await go(run, env);
      Object.assign(run, { stage: "held", since: w.t, reason });
      w.report("pass");
      await go(run, env);
      expect(run.stage).toBe("held");
      expect(run.reports).toEqual([]);
    },
  );

  test("a retry still wins over a late verdict", async () => {
    const { w, env, run } = await timedOut();
    w.report("pass");
    w.reports.push({ pr: URL, at: w.t, step: "", kind: "retry" });
    await go(run, env);
    expect(at(run)).toBe("agent:agent review");
    expect(w.spawned.map((s) => s.name)).toEqual(["agent1", "agent2"]);
    expect(run.reports).toEqual([]);
  });
});
