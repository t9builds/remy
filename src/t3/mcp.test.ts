import { expect, test } from "bun:test";
import { startLogin } from "./login";
import { loginEnding, loginProblem, type ToolError, toolsOf } from "./mcp";

const DAY = 24 * 60 * 60_000;
const login = { url: "http://t3.test/mcp", token: "secret", expiresAt: Date.now() + 30 * DAY };

type Sent = { method: string; session: string | null; auth: string | null };

/** A T3 server: opens sessions s1, s2, …; `answer` gives each tool call's response. */
function server(answer: (call: number, session: string | null) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  let sessions = 0;
  let calls = 0;
  const send = (async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const { method } = JSON.parse(String(init.body));
    const session = headers.get("mcp-session-id");
    sent.push({ method, session, auth: headers.get("authorization") });
    if (method === "initialize") return new Response("{}", { headers: { "mcp-session-id": `s${++sessions}` } });
    if (method === "tools/call") return answer(++calls, session);
    return new Response("");
  }) as unknown as typeof fetch;
  return { sent, send };
}
const result = (value: unknown) => Response.json({ result: { content: [], structuredContent: value } });
const refused = (code: string, message: string) =>
  Response.json({ result: { isError: true, content: [{ type: "text", text: JSON.stringify({ code, message }) }] } });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e) => e as ToolError,
  );

test("a session is opened once and used for every call", async () => {
  const { sent, send } = server(() => result({ ok: 1 }));
  const call = toolsOf(login, send);
  expect(await call("a", {})).toEqual({ ok: 1 });
  await call("b", {});
  expect(sent.map((s) => s.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/call"]);
  expect(sent.at(-1)).toEqual({ method: "tools/call", session: "s1", auth: "Bearer secret" });
});

test("a server that restarted doesn't know the session, so a new one is opened and the call sent again", async () => {
  const { send } = server((_, session) => (session === "s1" ? new Response("", { status: 404 }) : result(session)));
  expect(await toolsOf(login, send)("a", {})).toBe("s2");
});

test("an answer sent as an event is read too", async () => {
  const event = 'event: message\ndata: {"result":{"structuredContent":{"n":2}}}\n\n';
  const { send } = server(() => new Response(event, { headers: { "content-type": "text/event-stream" } }));
  expect(await toolsOf(login, send)("a", {})).toEqual({ n: 2 });
});

test("a refusal has T3's code and says whether the call may have run", async () => {
  const no = server(() => refused("thread_not_found", "Thread x is no longer available."));
  expect(await failure(toolsOf(login, no.send)("a", {}))).toMatchObject({
    code: "thread_not_found",
    mayHaveRun: false,
  });
  const lost = server(() => refused("orchestration_error", "The reply was lost. The call may still have run there."));
  expect(await failure(toolsOf(login, lost.send)("a", {}))).toMatchObject({ mayHaveRun: true });
});

test("a call whose answer never comes may have run; one that never reached the server hasn't", async () => {
  const cut = server(() => Promise.reject(new Error("socket closed")));
  expect(await failure(toolsOf(login, cut.send)("a", {}))).toMatchObject({ mayHaveRun: true });
  const down = (() => Promise.reject(new Error("refused"))) as unknown as typeof fetch;
  expect(await failure(toolsOf(login, down)("a", {}))).toMatchObject({ mayHaveRun: false });
});

test("without a login that still holds, nothing is sent", async () => {
  expect(loginProblem(undefined)).toContain("remy t3 login");
  const { sent, send } = server(() => result(1));
  const old = toolsOf({ ...login, expiresAt: Date.now() - 1 }, send);
  expect((await failure(old("a", {})))?.message).toContain("ran out");
  expect(sent).toEqual([]);
});

test("the user hears of a login three days before it ends, and once it has", () => {
  const at = Date.UTC(2030, 0, 10);
  expect(loginEnding({ ...login, expiresAt: at }, at - 4 * DAY)).toBeUndefined();
  expect(loginEnding({ ...login, expiresAt: at }, at - 2 * DAY)).toContain("ends on 2030-01-10");
  expect(loginEnding({ ...login, expiresAt: at }, at + 1)).toContain("ran out");
  expect(loginEnding(undefined, at)).toBeUndefined();
});

/** T3's OAuth endpoints; `asked` is what the token was asked for with. */
function oauth() {
  const asked: Record<string, string>[] = [];
  const send = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/.well-known/oauth-authorization-server")
      return Response.json({
        authorization_endpoint: "http://t3.test/authorize",
        token_endpoint: "http://t3.test/token",
        registration_endpoint: "http://t3.test/register",
      });
    if (path === "/register") return Response.json({ client_id: "client-1" });
    asked.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    return Response.json({ access_token: "tok", expires_in: 60 });
  }) as typeof fetch;
  return { asked, send };
}

test("signing in: the approved page's address becomes the login", async () => {
  const { asked, send } = oauth();
  const { approve, finish } = await startLogin("http://t3.test/mcp", "http://127.0.0.1:1/callback", send);
  const q = new URL(approve).searchParams;
  expect(q.get("code_challenge_method")).toBe("S256");
  const got = await finish(`http://127.0.0.1:1/callback?code=c1&state=${q.get("state")}`);
  expect(got).toMatchObject({ url: "http://t3.test/mcp", token: "tok" });
  expect(got.expiresAt).toBeGreaterThan(Date.now() + 50_000);
  expect(asked[0]).toMatchObject({ code: "c1", client_id: "client-1", redirect_uri: "http://127.0.0.1:1/callback" });
  const digest = new Bun.CryptoHasher("sha256").update(asked[0]!.code_verifier!).digest("base64url");
  expect(q.get("code_challenge")).toBe(digest);
});

test("an address from another sign-in, or a denied one, is refused", async () => {
  const { asked, send } = oauth();
  const { approve, finish } = await startLogin("http://t3.test/mcp", "http://127.0.0.1:1/callback", send);
  const state = new URL(approve).searchParams.get("state");
  expect(finish("http://127.0.0.1:1/callback?code=c1&state=other")).rejects.toThrow("isn't from this sign-in");
  expect(finish(`http://127.0.0.1:1/callback?error=access_denied&state=${state}`)).rejects.toThrow("access_denied");
  expect(asked).toEqual([]);
});
