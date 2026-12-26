import { expect, test } from "bun:test";
import { SlackError, type SlackMessage } from "./client";
import { ChannelWatcher, type Trigger, type WatchState } from "./watch";

const ME = "UME";
const BOT = "UBOT";

/** A channel with top-level messages and thread replies, served the way the Slack client methods return them. */
function fakeSlack() {
  const top: SlackMessage[] = [];
  const replies: Record<string, SlackMessage[]> = {};
  const reacted: { channel: string; message: SlackMessage }[] = [];
  let clock = Math.floor(Date.now() / 1000) + 1;
  const ts = () => `${clock++}.000100`;
  return {
    top,
    reacted,
    say(user: string, text: string) {
      const m: SlackMessage = { ts: ts(), user, text };
      top.push(m);
      return m;
    },
    reply(root: SlackMessage, user: string, text: string) {
      const m: SlackMessage = { ts: ts(), thread_ts: root.ts, user, text };
      (replies[root.ts] ??= []).push(m);
      root.reply_count = replies[root.ts]!.length;
      root.latest_reply = m.ts;
      return m;
    },
    api: {
      memberChannels: async () => [{ id: "C1", name: "bugs" }],
      recent: async () => top.slice(-100),
      replies: async (_c: string, root: string, oldest: string) => (replies[root] ?? []).filter((m) => m.ts > oldest),
      reactedBy: async () => [...reacted].reverse(),
    },
  };
}

function watcher(
  slack: ReturnType<typeof fakeSlack>,
  tracked = new Set<string>(),
  trustedApps?: string[],
  state: WatchState = { channels: {}, handled: {} },
) {
  const fired: Trigger[] = [];
  const w = new ChannelWatcher(slack.api as any, {
    me: ME,
    bot: BOT,
    trustedApps,
    emoji: "mouse",
    state,
    isTracked: (_c, root) => tracked.has(root),
    onTrigger: async (t) => void fired.push(t),
    save: () => {},
    log: () => {},
  });
  return { w, fired, state };
}

test("ignores everything from before the first scan", async () => {
  const s = fakeSlack();
  const old = s.say("UALEX", "login is broken");
  s.reply(old, ME, `<@${BOT}> fix this`);
  const { w, fired } = watcher(s);
  await w.scan();
  expect(fired).toEqual([]);
});

test("a mention in a thread starts a task for that thread", async () => {
  const s = fakeSlack();
  const { w, fired } = watcher(s);
  await w.scan();
  const bug = s.say("UALEX", "login times out on staging");
  s.reply(bug, "USAM", "same here");
  const ask = s.reply(bug, ME, `<@${BOT}> fix this, it's in api`);
  await w.scan();
  expect(fired.map((t) => [t.kind, t.root, t.message.ts])).toEqual([["mention", bug.ts, ask.ts]]);
  await w.scan();
  expect(fired.length).toBe(1);
});

test("replies on a thread that existed before the start are still seen", async () => {
  const s = fakeSlack();
  const bug = s.say("UALEX", "export fails");
  s.reply(bug, "USAM", "since Monday");
  const { w, fired } = watcher(s);
  await w.scan();
  s.reply(bug, ME, `<@${BOT}> please look`);
  await w.scan();
  expect(fired.map((t) => t.root)).toEqual([bug.ts]);
});

test("only the owner's mentions count", async () => {
  const s = fakeSlack();
  const { w, fired } = watcher(s);
  await w.scan();
  s.say("UTEAMMATE", `<@${BOT}> fix this`);
  s.say(ME, "no mention here");
  await w.scan();
  expect(fired).toEqual([]);
});

test("a mention posted through an app counts only when the app is in trustedApps", async () => {
  for (const [trusted, count] of [
    [undefined, 0],
    [["AVERIFY"], 1],
  ] as const) {
    const s = fakeSlack();
    const { w, fired } = watcher(s, new Set(), trusted && [...trusted]);
    await w.scan();
    const bug = s.say("UALEX", "crash on save");
    const ask = s.reply(bug, ME, `<@${BOT}> fix this`);
    ask.bot_id = "BAPP";
    ask.app_id = "AVERIFY";
    await w.scan();
    expect(fired.length).toBe(count);
  }
});

test("mentions in a thread that already has a task are left to Remy's thread reader", async () => {
  const s = fakeSlack();
  const bug = s.say("UALEX", "crash on save");
  const tracked = new Set([bug.ts]);
  const { w, fired } = watcher(s, tracked);
  await w.scan();
  s.reply(bug, ME, `<@${BOT}> also check the tests`);
  await w.scan();
  expect(fired).toEqual([]);
});

test("the trigger emoji on a top-level message starts a task, once", async () => {
  const s = fakeSlack();
  const { w, fired } = watcher(s);
  await w.scan();
  const bug = s.say("UALEX", "checkout button does nothing");
  await w.scan();
  bug.reactions = [{ name: "mouse", users: [ME] }];
  await w.scan();
  await w.scan();
  expect(fired.map((t) => [t.kind, t.root])).toEqual([["reaction", bug.ts]]);
});

test("someone else's emoji, or another emoji, does nothing", async () => {
  const s = fakeSlack();
  const { w, fired } = watcher(s);
  await w.scan();
  const bug = s.say("UALEX", "typo on pricing page");
  bug.reactions = [
    { name: "mouse", users: ["UTEAMMATE"] },
    { name: "eyes", users: [ME] },
  ];
  await w.scan();
  expect(fired).toEqual([]);
});

test("the emoji on a reply comes from reactions.list and targets the reply's thread", async () => {
  const s = fakeSlack();
  const bug = s.say("UALEX", "search is slow");
  const detail = s.reply(bug, "USAM", "p95 is 4s");
  const { w, fired } = watcher(s);
  await w.scan(); // baseline
  s.reacted.push({ channel: "C1", message: { ...detail, reactions: [{ name: "mouse", users: [ME] }] } });
  await w.scan();
  expect(fired.map((t) => [t.kind, t.root, t.message.ts])).toEqual([["reaction", bug.ts, detail.ts]]);
});

test("reactions that existed at the first scan don't fire", async () => {
  const s = fakeSlack();
  const bug = s.say("UALEX", "old bug");
  const r = s.reply(bug, "USAM", "old detail");
  s.reacted.push({ channel: "C1", message: { ...r, reactions: [{ name: "mouse", users: [ME] }] } });
  const { w, fired } = watcher(s);
  await w.scan();
  await w.scan();
  expect(fired).toEqual([]);
});

test("without reactions.list the watcher keeps working", async () => {
  const s = fakeSlack();
  let reads = 0;
  s.api.reactedBy = async () => {
    reads++;
    throw new SlackError("reactions.list", "missing_scope");
  };
  const { w, fired } = watcher(s);
  await w.scan();
  s.say(ME, `<@${BOT}> add a dark mode toggle`);
  await w.scan();
  expect(fired.length).toBe(1);
  expect(reads).toBe(1); // a scope the token lacks doesn't come back by itself
});

test("the emoji on a reply still works after a reactions.list that failed in passing", async () => {
  for (const error of [
    new TypeError("fetch failed"),
    new SyntaxError("Failed to parse JSON"), // a 5xx with an HTML body
    new SlackError("reactions.list", "ratelimited", 30),
  ]) {
    const s = fakeSlack();
    const detail = s.reply(s.say("UALEX", "search is slow"), "USAM", "p95 is 4s");
    const { w, fired } = watcher(s);
    await w.scan(); // baseline
    const { reactedBy } = s.api;
    s.api.reactedBy = async () => {
      throw error;
    };
    await w.scan();
    s.api.reactedBy = reactedBy;
    s.reacted.push({ channel: "C1", message: { ...detail, reactions: [{ name: "mouse", users: [ME] }] } });
    await w.scan();
    expect(fired.map((t) => t.message.ts)).toEqual([detail.ts]);
  }
});

/** A mention, then a task that won't start: `start` stands in for the bridge's startTask. */
async function mentionWithFailingStart(start: (t: Trigger) => Promise<void>) {
  const s = fakeSlack();
  const { w, fired, state } = watcher(s);
  await w.scan();
  const bug = s.say("UALEX", "orders page is slow");
  const ask = s.reply(bug, ME, `<@${BOT}> take a look`);
  const deliver = (w as any).opts.onTrigger;
  (w as any).opts.onTrigger = start;
  return { s, w, fired, state, ask, restore: () => ((w as any).opts.onTrigger = deliver) };
}

test("a look that times out after seeing a mention doesn't lose it: the next look starts its task", async () => {
  const { w, fired, ask, restore } = await mentionWithFailingStart(async () => {
    throw new DOMException("The operation timed out.", "TimeoutError");
  });
  await w.scan();
  restore();
  await w.scan();
  expect(fired.map((t) => t.message.ts)).toEqual([ask.ts]);
  await w.scan();
  expect(fired.length).toBe(1);
});

test("a mention whose task_request isn't delivered is retried until it is", async () => {
  let attempts = 0;
  const { w, fired, ask, restore } = await mentionWithFailingStart(async () => {
    attempts++;
    throw new SlackError("conversations.replies", "internal_error");
  });
  await w.scan();
  await w.scan();
  expect(attempts).toBe(2);
  restore();
  await w.scan();
  expect(fired.map((t) => t.message.ts)).toEqual([ask.ts]);
});

test("state saved while a task is still starting holds the mention, so a restart still delivers it", async () => {
  let saved = "";
  const { s, w, ask, state } = await mentionWithFailingStart(async () => {
    saved = JSON.stringify(state); // another loop saves the state file mid-look; then the daemon stops
    throw new Error("stopped");
  });
  await w.scan();
  const after = watcher(s, new Set(), undefined, JSON.parse(saved));
  await after.w.scan();
  expect(after.fired.map((t) => t.message.ts)).toEqual([ask.ts]);
});

/** A watcher whose state holds an undelivered mention of a years-old message, first seen `seenAgo` ms ago. */
async function retryOld(seenAgo: number) {
  const logs: string[] = [];
  const old: Trigger = {
    channel: "C1",
    channelName: "bugs",
    root: "1.000100",
    kind: "mention",
    message: { ts: "1.000100", user: ME, text: `<@${BOT}> hi` },
  };
  const state: WatchState = { channels: {}, handled: { "C1:1.000100": Date.now() - seenAgo }, undelivered: [old] };
  const w = new ChannelWatcher(fakeSlack().api as any, {
    me: ME,
    bot: BOT,
    emoji: "mouse",
    state,
    isTracked: () => false,
    onTrigger: async () => {
      throw new Error("thread_not_found");
    },
    save: () => {},
    log: (...a) => void logs.push(a.join(" ")),
  });
  await w.scan();
  return { state, logs };
}

test("an undelivered trigger is given up a day after the watcher saw it, with a log line", async () => {
  const { state, logs } = await retryOld(25 * 3600_000);
  expect(state.undelivered).toBeUndefined();
  expect(logs.some((l) => l.includes("C1/1.000100") && l.includes("giving up"))).toBe(true);
});

test("a trigger on an old message still gets its retries: the day counts from when the watcher saw it", async () => {
  const { state } = await retryOld(60_000);
  expect(state.undelivered?.length).toBe(1);
});

test("the state is saved once a task_request is out, so a restart doesn't send it again", async () => {
  const s = fakeSlack();
  const state: WatchState = { channels: {}, handled: {} };
  let saved = "";
  const w = new ChannelWatcher(s.api as any, {
    me: ME,
    bot: BOT,
    emoji: "mouse",
    state,
    isTracked: () => false,
    onTrigger: async () => {},
    save: () => void (saved = JSON.stringify(state)),
    log: () => {},
  });
  await w.scan();
  s.say(ME, `<@${BOT}> add a dark mode toggle`);
  s.api.recent = async () => {
    const msgs = s.top.slice(-100);
    s.api.recent = async () => {
      throw new Error("The operation timed out."); // the look after the delivery stalls, then the daemon stops
    };
    return msgs;
  };
  await w.scan().catch(() => {});
  expect(JSON.parse(saved).undelivered).toBeUndefined();
});

test("a trigger emoji stays handled for good: neither time nor the message coming back into view fires it again", async () => {
  const s = fakeSlack();
  const old = s.say("UALEX", "export fails"); // reacted to before the first scan
  old.reactions = [{ name: "mouse", users: [ME] }];
  const { w, fired, state } = watcher(s);
  await w.scan();
  const bug = s.say("UALEX", "checkout button does nothing");
  bug.reactions = [{ name: "mouse", users: [ME] }];
  await w.scan();
  expect(fired.map((t) => t.message.ts)).toEqual([bug.ts]);
  // Three weeks on, with both messages out of view for a while.
  for (const k of Object.keys(state.handled)) state.handled[k]! -= 21 * 24 * 3600_000;
  const msgs = s.top.splice(0);
  await w.scan();
  s.top.push(...msgs);
  await w.scan();
  await w.scan();
  expect(fired.length).toBe(1);
});
