/**
 * Built-in: the factory (ADR-0004). Takes a PR from "agent says it's done" to verified on production, by the pipeline
 * its repo defines in `.remy/factory.ts`, for repos listed in `extensions.repos` only.
 *
 * On every tick it starts a run for each ready PR of a session on this machine (each person's Remy acts on its own
 * machine's PRs) and for each PR you named with `remy factory start` (ADR-0013), moves every run on (pipeline.ts),
 * and keeps the waiting list in step: a run in progress keeps its session off the list, a held one is a judgment call
 * on it. A run whose change came from a Slack thread keeps its progress out of that thread, and DMs you when it holds
 * (ADR-0024). A start report is taken once: the `starts` state remembers it after its run is dropped. Autonomy is the
 * lower of the repo's and yours (ADR-0006). Step agents count against `maxFactoryAgents`, and a usage limit pauses new
 * ones for a while. A workspace with `autoPickup` also has your own new PRs started without
 * a session or `remy factory start` (auto-pickup.ts, ADR-0018).
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Remy, SessionRef } from "../../sdk/extension";
import { type Factory, lowerLevel } from "../../sdk/factory";
import { defang } from "../../shared/notices";
import { autoPickup, type PickupWorld } from "./auto-pickup";
import { formatRuns } from "./format";
import { appendReport, deploy, deployed, headOf, livePickup, mergePr, prDetail, readReports, repoRootOf } from "./live";
import { type Loaded, loadFactory } from "./load";
import { advance, type Env, fixOfferLapsed, isActive, type Run, YES } from "./pipeline";

/** Claude Code's own words for a reached limit, e.g. "You've hit your session limit · resets 8:10pm (Europe/Prague)". */
const LIMIT_NOTICE =
  /^(You've hit your\b[^.\n]{0,40}\blimit\b|Claude AI usage limit reached|API Error: (429\b|.*\brate.?limit))/i;

/**
 * Whether a turn ended on Claude Code's limit notice: the whole last message is that notice. An agent's own words about
 * rate limits (a review of Slack polling, say) mention the same terms and must not pause the factory.
 */
export const endedOnUsageLimit = (last = "") => {
  const text = last.trim();
  return text.length <= 200 && LIMIT_NOTICE.test(text);
};

/** Whether `claude --bg` refused to start an agent because of a limit: its output carries the notice on a line of its own. */
export const spawnHitUsageLimit = (message = "") =>
  message.split(/\n|: /).some((part) => LIMIT_NOTICE.test(part.trim()));
const BACKOFF_MS = 30 * 60_000;
/** Runs that need nothing more are dropped after this long. */
const KEEP_MS = 7 * 24 * 3_600_000;
/** What a run keeps about itself as it moves, rather than about its PR. */
type NewRunState = "step" | "round" | "stage" | "since" | "stepSince" | "reports" | "approved" | "earlier";

/** A PR the factory takes on: open, out of draft, not red, no changes requested, its author not mid-turn. */
export const isReady = (s: SessionRef) =>
  !s.role &&
  !!s.pr?.head &&
  s.pr.state === "OPEN" &&
  !s.pr.draft &&
  s.pr.ci !== "fail" &&
  s.pr.review !== "CHANGES_REQUESTED" &&
  s.status !== "busy";

/** A step agent or fixer that no run has as its current agent. Sessions without the factory's role are never one. */
const isOrphan = (s: SessionRef, current: Set<string>) => s.role === "factory" && !current.has(s.name);

/**
 * Whether `head` is nothing new to a run: the commit it checked, or the fixes its last agent reported. A run held right
 * after an agent pushed still has the head that agent started on, and the factory's own push must not restart it. Only
 * `fixed` says the agent pushed: with any other verdict, a new head in its report is someone else's push.
 */
const hasSeen = (run: Run, head?: string) => {
  const last = run.reports.at(-1);
  return run.head === head || (last?.verdict === "fixed" && last.head === head);
};

export default (remy: Remy) => createFactory()(remy);

/** The factory extension; `world` and `pickup` replace parts of the real gh/gcloud/claude world, for tests. */
export const createFactory =
  (world: Partial<Env> = {}, pickup: Partial<PickupWorld> = {}) =>
  (remy: Remy) => {
    const trusted = new Map(remy.trustedRepos().map((r) => [r.root, r.repo] as const));
    const loaded = new Map<string, Loaded>();
    const runs = remy.state.get<Record<string, Run>>("runs", {});
    // The `at` of the last start report taken for each PR: a report is used once, however long its run lives.
    const starts = remy.state.get<Record<string, number>>("starts", {});
    let backoffUntil = remy.state.get("backoffUntil", 0);
    const tried = new Set<string>();
    const save = () => {
      remy.state.set("runs", runs);
      remy.state.set("starts", starts);
      remy.state.set("backoffUntil", backoffUntil);
    };

    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 18); don't add to it
    async function factoryAt(root: string) {
      if (!trusted.has(root)) return undefined;
      const path = join(root, ".remy", "factory.ts");
      const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
      let l = loaded.get(root);
      if (!l || l.mtime !== mtime) {
        l = mtime ? await loadFactory(root) : { mtime: 0 };
        loaded.set(root, l);
        if (l.error) remy.log(`${path} not used:`, l.error);
      }
      return l.factory;
    }
    const autonomy = (f: Factory) => lowerLevel(f.autonomy ?? "notify", remy.config.autonomy ?? "notify");
    const label = (r: Run) => `factory:${r.repo.split("/").pop()}#${r.number}`;

    /** Post about a run in the DM, in a thread of the run's own rather than its session's. */
    const dm = (r: Run, text: string) => remy.post(text, { workspace: r.workspace, session: label(r) });

    // Each run's pending ask, so a run that moves on without its answer can withdraw the question.
    const pendingAsks = new Map<string, AbortController>();
    const withdraw = (run: Run) => {
      pendingAsks.get(run.pr)?.abort();
      pendingAsks.delete(run.pr);
    };

    function ask(run: Run, question: string) {
      withdraw(run);
      const asked = run.ask;
      const ctl = new AbortController();
      pendingAsks.set(run.pr, ctl);
      // A thread of its own per question (`since` is when it was asked, and survives a restart): messengers tag a reply
      // with its thread's session, so one to an older question never answers this one.
      const session = `${label(run)}@${run.since.toString(36)}`;
      remy
        .ask(question, { session, workspace: run.workspace, signal: ctl.signal })
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 16); don't add to it
        .then(async (answer) => {
          if (pendingAsks.get(run.pr) === ctl) pendingAsks.delete(run.pr);
          const r = runs[run.pr];
          if (!r?.ask || r.ask !== asked || r.ask.answer !== undefined) return;
          if (r.ask.purpose === "fix" && YES.test(answer)) {
            const failed = r.reports.findLast((x) => x.verdict === "fail");
            const spawned = await remy.spawn({
              repo: r.repoDir,
              task: `Fix ${r.pr} ("${r.title}") after it failed ${failed?.step ?? "a check"}: ${failed?.summary ?? r.reason ?? ""}`,
              slackTask: r.slackTask,
            });
            await remy.post(`Started *${spawned.name}* on a fix for #${r.number}.`, { workspace: r.workspace });
          }
          asked.answer = answer;
          save();
        })
        .catch((e) => {
          if (pendingAsks.get(run.pr) === ctl) pendingAsks.delete(run.pr);
          if (!ctl.signal.aborted) remy.log("ask failed", run.pr, e?.message ?? e);
        });
    }

    const env: Env = {
      now: Date.now,
      pr: prDetail,
      merge: mergePr,
      deployed: (sha, e, run) => deployed(sha, e, run.repoDir),
      deploy: (sha, e, run) => deploy(sha, e, run.repoDir),
      canStartAgent: () =>
        Date.now() >= backoffUntil &&
        Object.values(runs).filter(
          (r) => (r.stage === "agent" || r.stage === "fixing" || r.stage === "resolving") && r.agent,
        ).length < (remy.config.maxFactoryAgents ?? 5),
      spawn: async (run, step, prompt) => {
        try {
          const r = await remy.spawn({
            repo: run.repoDir,
            task: `${step.name} for ${run.repo}#${run.number}`,
            prompt,
            role: "factory",
            pr: run.pr,
            worktree: true,
            step: step.name,
            models: loaded.get(run.repoDir)?.factory?.models,
            slackTask: run.slackTask,
          });
          return { name: r.name, id: r.id, model: r.model, effort: r.effort, link: r.link };
        } catch (e: any) {
          if (spawnHitUsageLimit(String(e?.message))) backoffUntil = Date.now() + BACKOFF_MS;
          throw e;
        }
      },
      // As of the look at the sessions that raised this tick; a just-started agent may not be in it yet (GRACE_MS).
      agentStatus: async (a) =>
        remy.sessions().find((s) => (a.id ? s.sessionId.startsWith(a.id) : s.name === a.name))?.status,
      close: async (a) =>
        void (await remy.close(a.name).catch((e) => remy.log("close failed", a.name, e?.message ?? e))),
      reports: readReports,
      ask,
      // A session started from a Slack thread posts there, where others read along: its run says nothing but what you
      // have to see, and says that in the DM.
      notify: async (run, text, urgent) => {
        if (!run.slackTask) await remy.post(text, { workspace: run.workspace, session: run.session });
        else if (urgent) await dm(run, text);
      },
      tellReporter: (run, text) =>
        remy
          .tellReporter(run.slackTask!, text)
          .catch((e) => remy.log("couldn't tell the reporter", run.pr, e?.message ?? e)),
      runs: () => Object.values(runs),
      ...world,
    };

    /** The waiting list: a run in progress keeps its session off it; a held one is a judgment call on it. */
    function syncWaitingList(run: Run) {
      const base = { key: run.pr, label: run.session, session: run.session, workspace: run.workspace, url: run.pr };
      // A run that went on with its question unanswered (an offer that lapsed, a merge by hand) withdraws it.
      if (run.stage !== "asking") withdraw(run);
      if (run.stage === "done") return remy.waitingList.remove(run.pr);
      if (run.stage === "held")
        return remy.waitingList.add({
          ...base,
          rank: run.urgent ? 0 : 2,
          why: run.reason ?? "waits for you",
          action: `decide, then \`remy factory retry ${run.pr}\``,
        });
      remy.waitingList.add({ ...base, rank: 3, why: "in the factory", action: "nothing yet", hide: true });
    }

    // What each run last told other extensions, so `factory.run` is raised when a run moves rather than every tick.
    const announced = new Map<string, string>();

    /** `factory.run` for other extensions (an issue tracker, say), unawaited so their handlers never slow a tick. */
    function announce(run: Run) {
      const state = run.stage === "done" ? "done" : run.stage === "held" || run.stage === "asking" ? "held" : "running";
      const step = loaded.get(run.repoDir)?.factory?.steps[run.step]?.name;
      const merged = !!run.mergeSha;
      const key = `${state} ${step} ${merged}`;
      if (announced.get(run.pr) === key) return;
      announced.set(run.pr, key);
      const { pr, number, title, repo, session, workspace, reason } = run;
      void remy.emit("factory.run", {
        run: { pr, number, title, repo, session, workspace, state, step, merged, reason },
      });
    }

    /** Tell you that a run whose progress you don't see waits for you, unless it holds because you just said no. */
    const tellHeld = (run: Run) =>
      dm(
        run,
        `🛑 *#${run.number} ${defang(run.title)}* waits for you: ${defang(run.reason ?? "")}\nDecide, then \`remy factory retry ${run.pr}\``,
      ).catch((e) => remy.log("couldn't say it's held", run.pr, e?.message ?? e));

    /** Moves a run on as far as it goes now, and tells the waiting list, the other extensions and you where it is. */
    async function moveOn(run: Run, f: Factory) {
      const heldSince = run.stage === "held" ? run.since : undefined;
      try {
        await advance(run, f, autonomy(f), env);
      } catch (e: any) {
        remy.log("factory step failed", run.pr, e?.message ?? e);
      }
      if (run.slackTask && run.stage === "held" && run.since !== heldSince && !run.ask) await tellHeld(run);
      syncWaitingList(run);
      announce(run);
    }

    /** A run from the first step, when the repo has a factory that may do more than notify. True when it made one. */
    async function startRun(fields: Omit<Run, NewRunState>) {
      const f = await factoryAt(fields.repoDir);
      if (!f || autonomy(f) === "notify") return false;
      const now = Date.now();
      const had = runs[fields.pr];
      runs[fields.pr] = {
        ...fields,
        // A run started over by hand (`remy factory start`) has no session to say what its PR was for.
        slackTask: fields.slackTask ?? had?.slackTask,
        step: 0,
        round: 1,
        stage: "running",
        since: now,
        stepSince: now,
        reports: [],
        approved: [],
        // Agents of the run before it may still work on the PR: a resolver waits for them.
        earlier: had && [...(had.earlier ?? []), ...(had.agent ? [{ name: had.agent.name, id: had.agent.id }] : [])],
      };
      remy.log("factory run started", fields.pr);
      return true;
    }

    let ticking = false;
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 61); don't add to it
    remy.on("tick", async () => {
      if (ticking) return;
      ticking = true;
      try {
        for (const s of remy.sessions().filter(isReady)) {
          const pr = s.pr!;
          const had = runs[pr.url];
          // A held or finished run starts over once its PR has new commits that aren't the factory's own.
          if (had && (isActive(had) || hasSeen(had, pr.head))) continue;
          const root = repoRootOf(s.cwd);
          await startRun({
            pr: pr.url,
            number: pr.number,
            title: pr.title,
            repo: s.repo ?? trusted.get(root)!,
            repoDir: root,
            branch: s.branch ?? "",
            session: s.name,
            workspace: s.workspace,
            about: s.about,
            slackTask: s.slackTask,
            head: pr.head!,
          });
        }
        // `remy factory start`: a PR no session of yours is on. A start report is taken once: when it makes a run, or
        // when its run is already going. The reports file is never pruned, so what was taken is remembered apart from
        // the run (which is dropped after KEEP_MS), or an old report would start a dropped run over. One whose repo's
        // factory can't load right now is tried again on later ticks, until it is KEEP_MS old.
        const now = Date.now();
        for (const [url, at] of Object.entries(starts)) if (now - at > KEEP_MS) delete starts[url];
        for (const r of env.reports()) {
          if (r.kind !== "start" || !r.start || !r.head || now - r.at > KEEP_MS || r.at <= (starts[r.pr] ?? 0))
            continue;
          const had = runs[r.pr];
          const { repo, number } = r.start;
          if (
            (had && (isActive(had) || had.since >= r.at)) ||
            (await startRun({ ...r.start, pr: r.pr, head: r.head, session: `${repo.split("/").pop()}#${number}` }))
          )
            starts[r.pr] = r.at;
        }
        for (const [url, run] of Object.entries(runs)) {
          const f = await factoryAt(run.repoDir);
          if (!f || (!isActive(run) && Date.now() - run.since > KEEP_MS)) {
            if (!isActive(run) || !f) delete runs[url];
            remy.waitingList.remove(url);
            continue;
          }
          await moveOn(run, f);
        }
        // A factory agent no run is waiting on has nothing left to do: the PR was merged or closed by hand, or the run
        // went on, or is gone. Its PR isn't on the session (it works detached, or on a branch of its own), so the
        // test is whether any run has it as its current agent; one that does is never closed here.
        const current = new Set(Object.values(runs).flatMap((r) => (r.agent ? [r.agent.name] : [])));
        // Each is tried once per daemon run: a worktree with unpushed work is stopped rather than removed and stays
        // listed, and a close that fails would fail again, so retrying every tick would only respawn `claude`.
        for (const s of remy.sessions().filter((s) => isOrphan(s, current) && !tried.has(s.sessionId))) {
          tried.add(s.sessionId);
          remy.log("closing orphaned factory agent", s.name);
          await env.close({ name: s.name, id: s.sessionId });
        }
      } finally {
        save();
        ticking = false;
      }
    });

    // A step agent on another machine, whose verdict the daemon brings: from here it is as if it had run `remy report`.
    remy.on("session.reported", async ({ session, pr, step, verdict, summary, forReporter, model, effort, late }) => {
      // Named, the head now would vouch for commits pushed since; the gate has a pass without one checked again.
      const head = late ? undefined : await headOf(pr);
      appendReport({ pr, step, verdict, summary, forReporter, head, session: session.sessionId, model, effort });
    });

    // A step agent or fixer that stopped on a usage limit: pause new agents, and give its work to a fresh one later.
    remy.on("session.stopped", ({ session, last }) => {
      const run = Object.values(runs).find((r) => r.agent?.name === session.name);
      if (!run || !endedOnUsageLimit(last)) return;
      backoffUntil = Date.now() + BACKOFF_MS;
      run.agent = undefined;
      if (run.stage === "agent") run.stage = "running";
      save();
      remy.log("usage limit; factory agents paused until", new Date(backoffUntil).toISOString());
    });

    autoPickup(
      remy,
      { ...livePickup, ...pickup },
      {
        knows: (url) => !!runs[url] || !!starts[url],
        blocker: async (root) => {
          const f = await factoryAt(root);
          if (!f) return loaded.get(root)?.error ?? "no .remy/factory.ts";
          return autonomy(f) === "notify" ? "autonomy is notify, so the factory only reports" : undefined;
        },
      },
    );

    remy.registerCommand("factory", {
      description: "Where each PR stands in its factory pipeline",
      run: (_, ctx) =>
        formatRuns(
          Object.values(runs).filter((r) => r.workspace === ctx.workspace),
          (r) => loaded.get(r.repoDir)?.factory,
        ),
    });

    // Questions asked before a restart wait for their answers again, except a fix offer that lapsed while the daemon
    // was down: the next tick ends that run, and posting the question only to withdraw it would show a stale prompt.
    for (const run of Object.values(runs)) {
      if (run.stage === "asking" && run.ask && run.ask.answer === undefined && !fixOfferLapsed(run, Date.now()))
        ask(run, run.ask.question);
      // Not announced here: extensions loaded after this one have no handlers yet. The first tick announces every run.
      syncWaitingList(run);
    }
  };
