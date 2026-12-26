/** `remy send`: message an agent that runs in T3, for the coordinator or by hand. */
import { sendToAgent } from "../../sessions/send";
import { parse } from "../args";
import { pc } from "../ui";

export async function send(args: string[]) {
  const [name, ...rest] = parse(args, {}).positionals;
  const text = rest.join(" ").trim();
  if (!name || !text) throw new Error(`usage: ${pc.cyan("remy send <name> <message…>")}`);
  await sendToAgent(name, text);
  console.log(`Sent to ${name}.`);
}
