import { expect, test } from "bun:test";
import { sendToAgent } from "./send";

const row = (name: string, kind: string) => ({ name, kind, sessionId: `id-${name}`, cwd: "/r", startedAt: 1 });

test("only an agent in T3 is messaged here", async () => {
  const sent: string[][] = [];
  const w = {
    agents: async () => [row("basil", "t3"), row("sage", "background")],
    send: async (...a: [string, string]) => void sent.push(a),
  };
  await sendToAgent("basil", "use the enum", w);
  expect(sent).toEqual([["id-basil", "use the enum"]]);
  expect(sendToAgent("sage", "hi", w)).rejects.toThrow("SendMessage");
  expect(sendToAgent("dill", "hi", w)).rejects.toThrow('no session "dill"');
});
