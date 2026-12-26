/** Messaging an agent in T3. Claude Code's own `SendMessage` reaches a session only while its process lives, and T3 ends an idle one's. */

import { readJson } from "../shared/json-file";
import { PATHS } from "../shared/paths";
import { answerQuestions, readQuestions, readRemoteThread, sendToRemoteThread } from "../t3/remote-threads";
import { sendToThread } from "../t3/threads";
import { type AgentRow, listAgents } from "./agents";
import { type Spawned, threadAgent } from "./spawned";

/** Message the thread `id` of an agent in T3, wherever it runs: its next turn, or the answer to what it asks. */
export async function messageThread(id: string, text: string) {
  const machine = threadAgent(readJson<Spawned>(PATHS.spawned, {}), id)?.t3?.machine;
  if (!machine) return sendToThread(id, text);
  const asked = (await readRemoteThread(machine, id))?.question;
  if (!asked) return sendToRemoteThread(machine, id, text);
  const questions = await readQuestions(machine, id, asked);
  if (questions.length !== 1) throw new Error("it asks several questions at once: answer them in its thread or in T3");
  await answerQuestions(machine, id, asked, { [questions[0]!.id]: text });
}

type SendWorld = { agents: () => Promise<AgentRow[]>; send: (id: string, text: string) => Promise<void> };

const realWorld: SendWorld = { agents: () => listAgents(), send: messageThread };

/** Send `text` to the agent `name`: its next turn, or the answer to what it asks. */
export async function sendToAgent(name: string, text: string, w: SendWorld = realWorld) {
  const row = (await w.agents()).find((r) => r.name === name);
  if (!row) throw new Error(`no session "${name}"; \`remy status\` lists them`);
  if (row.kind !== "t3") throw new Error(`${name} doesn't run in T3; message it with Claude Code's SendMessage`);
  await w.send(row.sessionId, text);
}
