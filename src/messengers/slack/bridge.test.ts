import { expect, spyOn, test } from "bun:test";
import { dmThreadsToRead, reporterOf, SlackBridge, type ThreadInfo } from "./bridge";
import { SlackError } from "./client";

const now = Date.now();
const thread = (age: number, more: Partial<ThreadInfo> = {}): ThreadInfo => ({
  expectReply: false,
  postedAt: now - age,
  lastSeen: String(age),
  ...more,
});

test("a poll reads replies in DM threads Remy answered in, not only in its questions", () => {
  const read = dmThreadsToRead({
    answer: thread(3), // the coordinator answered under the user's message
    question: thread(10, { expectReply: true, session: "basil" }),
    task: thread(1, { channel: "C1" }), // channel threads are the watcher's
  });
  expect(read.map(([root]) => root)).toEqual(["question", "answer"]);
});

test("open questions come first, then the newest threads, up to the limit", () => {
  const threads = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`t${n}`, thread(n, { expectReply: n === 6 })]));
  expect(dmThreadsToRead(threads, 3).map(([root]) => root)).toEqual(["t6", "t1", "t2"]);
});

test("answered and stale questions don't take a slot from a conversation", () => {
  const stale = 40 * 60_000;
  const threads: Record<string, ThreadInfo> = { chat: thread(1) };
  for (let i = 0; i < 3; i++) threads[`answered${i}`] = thread(1000 + i, { expectReply: true, answered: true });
  for (let i = 0; i < 3; i++) threads[`stale${i}`] = thread(stale + i, { expectReply: true });
  expect(dmThreadsToRead(threads).map(([root]) => root)).toContain("chat");
});

test("the reporter wrote the message you reacted to, or started the thread you mentioned the bot in", () => {
  const me = { userId: "UME", trustedApps: ["AMINE"] };
  const first = { ts: "1", user: "UALEX", text: "login times out" };
  const reply = { ts: "2", user: "USAM", text: "same here, on the phone" };
  const mention = { ts: "3", user: "UME", text: "<@UBOT> fix this" };
  const thread = [first, reply, mention];
  expect(reporterOf({ kind: "mention", message: mention }, thread, me)).toBe("UALEX");
  expect(reporterOf({ kind: "reaction", message: reply }, thread, me)).toBe("USAM");
  // An issue tracker's card has a bot user, who nobody should ping; your own posts through a trusted app are yours.
  const card = { ts: "1", user: "UTRACKER", bot_id: "B1", app_id: "ATRACKER", text: "New issue" };
  expect(reporterOf({ kind: "mention", message: mention }, [card, mention], me)).toBeUndefined();
  const mine = { ...card, user: "UME", app_id: "AMINE" };
  expect(reporterOf({ kind: "reaction", message: mine }, [mine], me)).toBe("UME");
});

/** A bridge over a fake Slack: one DM, threads as arrays of messages. Nothing touches disk. */
function fakeBridge() {
  const pushes: [string, string, { thread?: string }][] = [];
  const sink: any = { push: async (...a: any[]) => void pushes.push(a as any), log: () => {}, permission() {} };
  const bridge: any = new SlackBridge(`test-${Math.random()}`, { userId: "U1" } as any, { bot: "x" }, sink, "mouse");
  bridge.save = () => {};
  const threads: Record<string, any[]> = {};
  const read: string[] = [];
  const posted: { text: string; markdown?: boolean }[] = [];
  let n = 200;
  bridge.slack = {
    openDm: async () => "D1",
    post: async (_c: string, text: string, th?: string, markdown?: boolean) => {
      posted.push({ text, markdown });
      const ts = `${++n}.0`;
      if (th) threads[th]?.push({ ts, user: "BOT", text });
      return ts;
    },
    history: async () => [],
    replies: async (_c: string, root: string, old: string) => {
      read.push(root);
      const t = threads[root];
      if (!t) throw new SlackError("conversations.replies", "thread_not_found");
      return t.filter((m) => m.ts > old);
    },
  };
  return { bridge, pushes, threads, read, posted };
}

test("post passes the markdown flag on to Slack", async () => {
  const { bridge, posted } = fakeBridge();
  await bridge.post("**hi**", { markdown: true });
  await bridge.post("plain");
  expect(posted).toEqual([
    { text: "**hi**", markdown: true },
    { text: "plain", markdown: undefined },
  ]);
});

test("the user's reply under the coordinator's answer in a DM thread reaches the coordinator", async () => {
  const { bridge, pushes, threads, read } = fakeBridge();
  threads["100.0"] = [];
  await bridge.post("answer", { thread: "100.0" });
  threads["100.0"].push({ ts: "300.0", user: "U1", text: "follow up", thread_ts: "100.0" });
  await bridge.pollOnce();
  expect(pushes.map(([kind, text, m]) => [kind, text, m.thread])).toEqual([["user_message", "follow up", "100.0"]]);
  // A post in a channel thread is the watcher's, not a DM thread to read.
  read.length = 0;
  await bridge.post("hi", { thread: "C1/500.0" });
  await bridge.pollOnce();
  await bridge.pollOnce();
  expect(read).not.toContain("500.0");
});

test("a thread whose root was deleted is dropped and the others are still read", async () => {
  const { bridge, pushes, threads, read } = fakeBridge();
  threads["100.0"] = [];
  await bridge.post("a", { thread: "100.0" });
  await bridge.post("b", { thread: "90.0" }); // 90.0 has no messages in the fake: Slack says thread_not_found
  bridge.state.threads["90.0"].postedAt += 1000; // newest, so it is read first
  threads["100.0"].push({ ts: "300.0", user: "U1", text: "still here", thread_ts: "100.0" });
  await bridge.pollOnce();
  expect(read).toEqual(["90.0", "100.0"]);
  expect(Object.keys(bridge.state.threads)).toEqual(["100.0"]);
  expect(pushes.map(([, text]) => text)).toEqual(["still here"]);
});

test("other Slack errors reach the poll loop", async () => {
  const { bridge } = fakeBridge();
  await bridge.post("a", { thread: "100.0" });
  bridge.slack.replies = async () => {
    throw new SlackError("conversations.replies", "ratelimited", 30);
  };
  await expect(bridge.pollOnce()).rejects.toThrow("ratelimited");
});

test("a channel thread Remy starts posting in is read from where the watcher left off", async () => {
  const { bridge, pushes, threads } = fakeBridge();
  bridge.state.watch = { channels: { C1: { since: "0", threads: { "100.0": "110.0" } } }, handled: {} };
  threads["100.0"] = [{ ts: "120.0", user: "U1", text: "<@UBOT> take a look", thread_ts: "100.0" }];
  // An agent posts in the thread before the watcher read the user's mention, which then skips the followed thread.
  await bridge.post("on it", { thread: "C1/100.0", session: "basil" });
  expect(bridge.state.threads["100.0"].lastSeen).toBe("110.0");
  await bridge.pollChannelThreads(true);
  expect(pushes.map(([kind, , m]) => [kind, m.thread])).toEqual([["user_message", "C1/100.0"]]);
});

/** Start the channel watcher on a Slack whose auth.test fails with each of `errors` in turn, then works. */
async function watchAfter(...errors: Error[]) {
  const { bridge, pushes } = fakeBridge();
  let asked = 0;
  bridge.slack.whoami = async () => {
    const error = errors[asked++];
    if (error) throw error;
    return { userId: "UBOT", scopes: ["channels:read", "groups:read", "channels:history", "groups:history"] };
  };
  bridge.slack.memberChannels = async () => [];
  bridge.slack.reactedBy = async () => [];
  // The wait before a retry passes at once; the watch loop's own wait, once it watches, never ends.
  const waits: unknown[] = [];
  const sleep = spyOn(Bun, "sleep").mockImplementation((ms) => {
    if (bridge.watcher) return new Promise(() => {});
    waits.push(ms);
    return Promise.resolve();
  });
  void bridge.startWatching();
  await new Promise((r) => setTimeout(r, 20));
  sleep.mockRestore();
  return { bridge, asked, waits, pushes };
}

test("channels are watched once Slack can be reached, when it couldn't at the start", async () => {
  const { bridge, waits, pushes } = await watchAfter(new TypeError("Unable to connect"));
  expect(waits).toEqual([30_000]);
  expect(pushes).toEqual([]);
  expect(bridge.botUserId).toBe("UBOT");
  expect(bridge.watcher).toBeDefined();
});

test("a token Slack refuses isn't tried again", async () => {
  const { bridge, asked } = await watchAfter(new SlackError("auth.test", "invalid_auth"));
  expect(asked).toBe(1);
  expect(bridge.watcher).toBeUndefined();
});

test("a token refused once Slack can be reached again is told to the coordinator, once", async () => {
  const { bridge, asked, pushes } = await watchAfter(
    new TypeError("Unable to connect"),
    new SlackError("auth.test", "token_revoked"),
  );
  expect(asked).toBe(2);
  expect(bridge.watcher).toBeUndefined();
  expect(pushes.length).toBe(1);
  expect(pushes[0]![0]).toBe("system");
  for (const part of [`"${bridge.workspace}"`, "token_revoked", `remy setup ${bridge.workspace}`])
    expect(pushes[0]![1]).toContain(part);
});
