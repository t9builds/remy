import { afterAll, expect, test } from "bun:test";
import type { Workspace } from "../sdk/config";
import { blocking } from "./messenger";
import { checkWorkspace, openWorkspaces, quietSink } from "./workspaces";

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

test("a broken workspace is off with its reason; the working ones still open", async () => {
  process.env.REMY_SLACK_BOT_TOKEN_WORK = "xoxb-test";
  process.env.REMY_TELEGRAM_BOT_TOKEN_PERSONAL = "1:test";
  process.env.REMY_SLACK_BOT_TOKEN_BOTH = "xoxb-test";
  process.env.REMY_TELEGRAM_BOT_TOKEN_BOTH = "1:test";
  globalThis.fetch = (async (url: string) => {
    if (url.includes("slack.com")) return Response.json({ ok: false, error: "invalid_auth" });
    if (url.endsWith("/getMe")) return Response.json({ ok: true, result: { id: 1, username: "remy_test_bot" } });
    if (url.endsWith("/getWebhookInfo")) return Response.json({ ok: true, result: { url: "" } });
    if (url.endsWith("/sendChatAction")) return Response.json({ ok: true, result: true });
    return Response.json({ ok: false, error_code: 404, description: "not found" });
  }) as any;

  const workspaces: Workspace[] = [
    { name: "work", repos: ["acme-corp/*"], slack: { userId: "U1", transport: "poll" } },
    { name: "personal", telegram: { userId: 42 } },
    // Both apps: Slack fails, Telegram keeps the workspace going.
    { name: "both", slack: { userId: "U1", transport: "poll" }, telegram: { userId: 42 } },
  ];
  const { bridges, off } = await openWorkspaces(workspaces, quietSink, { triggerEmoji: "mouse" });
  expect([...bridges.keys()].sort()).toEqual(["both", "personal"]);
  expect(off.map((o) => `${o.workspace}/${o.messenger}`).sort()).toEqual(["both/slack", "work/slack"]);
  expect(off[0]!.reason).toContain("invalid_auth");
});

test("a Slack workspace that can't be reached at the start still opens, so it works once the network does", async () => {
  process.env.REMY_SLACK_BOT_TOKEN_WORK = "xoxb-test";
  for (const answer of [
    () => Promise.reject(new TypeError("Unable to connect. Is the computer able to access the url?")),
    async () => new Response("<html>Bad gateway</html>", { status: 502 }),
    async () => Response.json({ ok: false, error: "ratelimited" }, { status: 429 }),
  ]) {
    globalThis.fetch = answer as any;
    const work: Workspace = { name: "work", slack: { userId: "U1", transport: "poll" } };
    const { bridges, off } = await openWorkspaces([work], quietSink, { triggerEmoji: "mouse" });
    expect([...bridges.keys()]).toEqual(["work"]);
    expect(off).toEqual([]);
  }
});

test("a workspace whose settings are wrong is off, also when Slack can't be reached", async () => {
  process.env.REMY_SLACK_BOT_TOKEN_WORK = "xoxb-test";
  globalThis.fetch = (() => Promise.reject(new TypeError("Unable to connect"))) as any;
  const work: Workspace = { name: "work", slack: { userId: "", transport: "poll" } };
  const { bridges, off } = await openWorkspaces([work], quietSink, { triggerEmoji: "mouse" });
  expect(bridges.size).toBe(0);
  expect(off.length).toBe(1);
});

test("an unreachable Slack only warns, so `remy start` counts it as working; a refused token fails", async () => {
  process.env.REMY_SLACK_BOT_TOKEN_WORK = "xoxb-test";
  const work: Workspace = { name: "work", slack: { userId: "U1", transport: "poll" } };
  globalThis.fetch = (() => Promise.reject(new TypeError("Unable to connect"))) as any;
  const unreachable = await checkWorkspace(work);
  expect(unreachable.filter((c) => !c.ok).map((c) => c.hint)).toEqual(["Unable to connect"]);
  expect(blocking(unreachable)).toEqual([]);
  globalThis.fetch = (async () => Response.json({ ok: false, error: "invalid_auth" })) as any;
  expect(blocking(await checkWorkspace(work)).map((c) => c.label)).toEqual(["Slack bot token works"]);
});
