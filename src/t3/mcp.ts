/**
 * Calls the tools of the T3 server on this machine over MCP, with the login `remy t3 login` got (login.ts). The `t3`
 * command (cli.ts) covers this machine only; a tool takes the id of a linked machine too, and T3 passes the call on.
 */
import { readJson } from "../shared/json-file";
import { PATHS } from "../shared/paths";

/** Remy's login at a T3 server. T3 gives no way to renew one: after `expiresAt` the user signs in again. */
export type Login = { url: string; token: string; expiresAt: number };

/** Runs a T3 tool and returns its result. Without an answer in `timeoutMs` it fails. */
export type CallTool = (tool: string, args: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

/** Why a tool call failed. `mayHaveRun`: the call may have been carried out all the same, so it isn't safe to repeat. */
export class ToolError extends Error {
  constructor(
    message: string,
    readonly mayHaveRun = false,
    /** T3's code for a call it refused, e.g. `thread_not_found`. */
    readonly code?: string,
  ) {
    super(message);
  }
}

const PROTOCOL = "2025-06-18";
/** T3 gives a machine that wakes up 10 seconds to answer. */
const TIMEOUT_MS = 20_000;

export const readLogin = () => readJson<Login | undefined>(PATHS.t3Login, undefined);

/** What stands in the way of using the login, if anything. */
export function loginProblem(login: Login | undefined, now = Date.now()): string | undefined {
  if (!login) return "not signed in to T3; run `remy t3 login`";
  return login.expiresAt <= now ? "the T3 login ran out; run `remy t3 login`" : undefined;
}

const WARN_BEFORE_MS = 3 * 24 * 60 * 60_000;

/** What to tell the user about a login that ends soon or has ended; nothing while it is fine, or was never there. */
export function loginEnding(login: Login | undefined, now: number): string | undefined {
  if (!login || login.expiresAt - now > WARN_BEFORE_MS) return undefined;
  const day = new Date(login.expiresAt).toISOString().slice(0, 10);
  return login.expiresAt <= now
    ? "🔑 Remy's T3 login ran out, so agents start on this machine only. Run `remy t3 login` to sign in again."
    : `🔑 Remy's T3 login ends on ${day}. Run \`remy t3 login\` before then, or agents start on this machine only.`;
}

type Reply = {
  result?: { content?: { text?: string }[]; structuredContent?: unknown; isError?: boolean };
  error?: { message: string };
};

/** An MCP response's JSON, which the server may send as a single server-sent event. */
function parseReply(contentType: string | null, text: string): Reply {
  const json = contentType?.includes("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("")
    : text;
  return JSON.parse(json);
}

/** T3's refusals are JSON: a code, and a message that says whether a call to another machine may have run there. */
function refusal(text: string) {
  let r: { code?: string; message?: string } = {};
  try {
    r = JSON.parse(text);
  } catch {}
  const message = r.message ?? (text || "T3 refused without saying why");
  return new ToolError(message, /may still have run/.test(message), r.code);
}

/** The tools of the server `login` is for. The MCP session is opened on the first call and again after a restart. */
export function toolsOf(login: Login, send: typeof fetch = fetch): CallTool {
  let session: string | undefined;

  const post = (body: object, timeoutMs: number) =>
    send(login.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${login.token}`,
        ...(session && { "mcp-session-id": session, "mcp-protocol-version": PROTOCOL }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });

  async function open() {
    session = undefined;
    const params = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "remy", version: "1" } };
    const r = await post({ id: 0, method: "initialize", params }, TIMEOUT_MS).catch((e) => {
      throw new ToolError(`the T3 server doesn't answer (${e?.message ?? e})`);
    });
    await r.text();
    if (r.status === 401) throw new ToolError("T3 no longer accepts Remy's login; run `remy t3 login`");
    session = r.headers.get("mcp-session-id") ?? undefined;
    if (!r.ok || !session) throw new ToolError(`the T3 server didn't start an MCP session (HTTP ${r.status})`);
    await (await post({ method: "notifications/initialized" }, TIMEOUT_MS)).text();
  }

  return async (name, args, timeoutMs = TIMEOUT_MS) => {
    const problem = loginProblem(login);
    if (problem) throw new ToolError(problem);
    const call = async () => {
      try {
        const r = await post({ id: 1, method: "tools/call", params: { name, arguments: args } }, timeoutMs);
        return { status: r.status, type: r.headers.get("content-type"), text: await r.text() };
      } catch (e: any) {
        throw new ToolError(`T3 didn't answer ${name} (${e?.message ?? e})`, true);
      }
    };
    if (!session) await open();
    let r = await call();
    // The server keeps sessions in memory: after a restart it doesn't know ours, and hasn't run the call.
    if (r.status === 404 || r.status === 401) {
      await open();
      r = await call();
    }
    if (r.status !== 200) throw new ToolError(`T3 answered ${name} with HTTP ${r.status}`, r.status >= 500);
    const reply = parseReply(r.type, r.text);
    if (reply.error) throw new ToolError(reply.error.message);
    if (reply.result?.isError) throw refusal(reply.result.content?.[0]?.text ?? "");
    return reply.result?.structuredContent;
  };
}

let tools: { login: Login; call: CallTool } | undefined;

/** `toolsOf` with the saved login, read on every call: `remy t3 login` replaces it while the daemon runs. */
export const callTool: CallTool = async (name, args, timeoutMs) => {
  const login = readLogin();
  const problem = loginProblem(login);
  if (!login || problem) throw new ToolError(problem ?? "not signed in to T3");
  if (tools?.login.token !== login.token) tools = { login, call: toolsOf(login) };
  return tools.call(name, args, timeoutMs);
};
