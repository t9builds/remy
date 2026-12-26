/**
 * Signing Remy in at a T3 server's MCP endpoint: OAuth with PKCE, approved by the user on T3's own page. T3 issues a
 * token for 30 days and offers no refresh token, so there is nothing to renew: the user approves again.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Login } from "./mcp";

type Server = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
};

const base64url = (b: Buffer) => b.toString("base64url");

async function json<T>(r: Response): Promise<T> {
  const text = await r.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!r.ok || !body) throw new Error(body?.error_description ?? `T3 answered with HTTP ${r.status}`);
  return body as T;
}

/**
 * Start a sign-in at the server with the MCP endpoint `url`. The user opens `approve`; T3 then sends their browser to
 * `redirectUri`, and `finish` turns the address it lands on into the login.
 */
export async function startLogin(url: string, redirectUri: string, send: typeof fetch = fetch) {
  const server = await json<Server>(await send(new URL("/.well-known/oauth-authorization-server", url)));
  const client = await json<{ client_id: string }>(
    await send(server.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Remy",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  const verifier = base64url(randomBytes(48));
  const state = base64url(randomBytes(16));
  const approve = new URL(server.authorization_endpoint);
  approve.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    state,
    resource: url,
  }).toString();

  return {
    approve: approve.toString(),
    async finish(landed: string): Promise<Login> {
      const answer = new URL(landed).searchParams;
      if (answer.get("state") !== state) throw new Error("that address isn't from this sign-in; start again");
      if (answer.get("error")) throw new Error(`T3 didn't approve it: ${answer.get("error")}`);
      const token = await json<{ access_token: string; expires_in: number }>(
        await send(server.token_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: answer.get("code") ?? "",
            redirect_uri: redirectUri,
            client_id: client.client_id,
            code_verifier: verifier,
            resource: url,
          }),
        }),
      );
      return { url, token: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
    },
  };
}
