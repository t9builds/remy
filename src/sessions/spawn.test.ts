import { expect, test } from "bun:test";
import { checkT3Access, remyDirArgs, startsInT3, TURN_REPORT, t3Prompt, turnReportArgs } from "./spawn";
import { questionOf } from "./waiting-list";

test("an agent gets the REMY_DIR of the Remy that starts it, through its settings", () => {
  expect(remyDirArgs({})).toEqual([]);
  expect(remyDirArgs({ REMY_DIR: "/tmp/verify/home" })).toEqual([
    "--settings",
    '{"env":{"REMY_DIR":"/tmp/verify/home"}}',
  ]);
});

test("an agent that reports in its thread is told how to end its turns; a factory step agent is not", () => {
  expect(turnReportArgs(undefined)).toEqual(["--append-system-prompt", TURN_REPORT]);
  expect(turnReportArgs("review")).toEqual([]);
});

test("the Next: example in the turn report is a question the waiting list catches", () => {
  const example = TURN_REPORT.match(/Example: `(Next: [^`]+)`/)?.[1];
  expect(example).toBeDefined();
  expect(questionOf(`Done, PR is up.\n\n${example}`)).toBe(example);
});

test("a statement Next: with no other question is not a waiting-list question", () => {
  expect(questionOf("Done, PR is up.\n\nNext: I will open the PR once CI is green.")).toBeUndefined();
});

test("T3 is opt-in, and only with full access allowed", () => {
  expect(startsInT3({})).toBeFalse();
  expect(startsInT3({ t3: { fullAccess: true } })).toBeTrue();
  expect(startsInT3({ t3: { enabled: false, fullAccess: true } })).toBeFalse();
  expect(() => checkT3Access({ t3: { fullAccess: false } }, undefined)).toThrow('"fullAccess": true');
  expect(() => checkT3Access({ t3: { fullAccess: true } }, "plan")).toThrow('permission mode "plan"');
  checkT3Access({ t3: { fullAccess: true } }, undefined);
  checkT3Access({ t3: { fullAccess: true } }, "bypassPermissions");
});

test("in T3 the turn report ends the first message; a factory step agent gets its prompt as is", () => {
  expect(t3Prompt("/remy:implement fix it", undefined)).toStartWith("/remy:implement fix it\n\n---\n");
  expect(t3Prompt("fix it", undefined)).toEndWith(TURN_REPORT);
  expect(t3Prompt("check it", "factory")).toBe("check it");
});
