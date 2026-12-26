import { expect, test } from "bun:test";
import type { Workspace } from "../sdk/config";
import { editedWorkspace } from "./setup";

const existing: Workspace = {
  name: "work",
  repos: ["acme-corp/*"],
  slack: { userId: "U1", transport: "poll" },
  telegram: { userId: 42 },
  both: "pings",
  main: "telegram",
  linear: { team: "ENG" },
  autoPickup: { authors: ["alex"], maxAgeHours: 48 },
};
/** As config.json holds it: without the undefined fields. */
const saved = (ws: Workspace) => JSON.parse(JSON.stringify(ws));

test("editing a workspace keeps the settings setup doesn't ask about", () => {
  const { autoPickup, ...answers } = existing;
  expect(saved(editedWorkspace(existing, answers))).toEqual(existing);
});

test("what the user turned off in setup is gone", () => {
  const answers: Workspace = { name: "work", repos: undefined, slack: existing.slack, linear: undefined };
  expect(saved(editedWorkspace(existing, answers))).toEqual({
    name: "work",
    slack: existing.slack,
    autoPickup: existing.autoPickup,
  });
});
