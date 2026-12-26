/** Messaging an agent in T3. Claude Code's own `SendMessage` reaches a session only while its process lives, and T3 ends an idle one's. */
import { sendToThread } from "../t3/threads";
import { type AgentRow, listAgents } from "./agents";

type SendWorld = { agents: () => Promise<AgentRow[]>; send: (id: string, text: string) => Promise<void> };

const realWorld: SendWorld = { agents: () => listAgents(), send: (id, text) => sendToThread(id, text) };

/** Send `text` to the agent `name`: its next turn, or the answer to what it asks. */
export async function sendToAgent(name: string, text: string, w: SendWorld = realWorld) {
  const row = (await w.agents()).find((r) => r.name === name);
  if (!row) throw new Error(`no session "${name}"; \`remy status\` lists them`);
  if (row.kind !== "t3") throw new Error(`${name} doesn't run in T3; message it with Claude Code's SendMessage`);
  await w.send(row.sessionId, text);
}
