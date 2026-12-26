/** `remy t3`: signing Remy in to T3 Code, which starting agents on linked machines takes, and listing those machines. */
import { createInterface } from "node:readline/promises";
import { loadConfig } from "../../config/config";
import { writeJson } from "../../shared/json-file";
import { PATHS } from "../../shared/paths";
import { t3 as runT3, t3Error } from "../../t3/cli";
import { startLogin } from "../../t3/login";
import { linkedMachines, machineNamed, shortOf } from "../../t3/machines";
import { parse } from "../args";
import { pc } from "../ui";

export async function t3(args: string[]) {
  const { values, positionals } = parse(args, { url: { type: "string" } });
  if (positionals[0] === "login") return login(values.url);
  if (positionals[0] === "machines") return machines();
  throw new Error(`usage: ${pc.cyan("remy t3 login [--url <mcp-url>] | remy t3 machines")}`);
}

/** The MCP endpoint of the T3 server on this machine. */
async function mcpUrl() {
  const r = await runT3(["mcp", "url"]);
  const url = r.out.match(/https?:\/\/\S+/)?.[0];
  if (!r.ok || !url) throw new Error(t3Error(r));
  return url;
}

/**
 * The user approves in a browser, which then lands on this process. On another computer than this one it can't: the
 * page fails to load there, and its address, pasted here, does the same.
 */
async function login(given: string | undefined) {
  const url = given ?? (await mcpUrl());
  const landed = Promise.withResolvers<string>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      if (new URL(req.url).pathname !== "/callback") return new Response("Not found", { status: 404 });
      landed.resolve(req.url);
      return new Response("Remy has what it needs. You can close this page.");
    },
  });
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const { approve, finish } = await startLogin(url, `http://127.0.0.1:${server.port}/callback`);
    console.log(
      [
        "Open this in a browser and approve it with Full access, or with the access your agents run in:",
        "",
        `  ${pc.cyan(approve)}`,
        "",
        pc.dim("T3 asks for a pairing code if that browser isn't signed in; `t3 auth pairing create` prints one."),
        pc.dim("If the browser is on another computer, the last page won't load: paste its address here."),
        "",
      ].join("\n"),
    );
    input.question("Address (or just wait): ").then(
      (pasted) => pasted.trim() && landed.resolve(pasted.trim()),
      () => {},
    );
    const got = await finish(await landed.promise);
    writeJson(PATHS.t3Login, got);
    console.log(`\n${pc.green("✓")} Signed in until ${new Date(got.expiresAt).toISOString().slice(0, 10)}.`);
  } finally {
    input.close();
    await server.stop(true);
  }
}

async function machines() {
  const linked = await linkedMachines();
  if (!linked.length) return console.log("No machine is linked. Link one in T3: Settings → Environments.");
  const wanted = loadConfig().t3?.machines ?? [];
  const lines = linked.map(async (m) => {
    const short = m.reachable ? await shortOf(m.id).catch((e) => [String(e?.message ?? e)]) : [];
    const state = !m.reachable ? "doesn't answer" : short.length ? `short of ${short.join(" and ")}` : "free";
    const place = wanted.findIndex((name) => machineNamed([m], name));
    return `${pc.bold(m.label)} · ${state} · ${m.access} · ${place < 0 ? "not in t3.machines" : `choice ${place + 1}`}`;
  });
  console.log((await Promise.all(lines)).join("\n"));
}
