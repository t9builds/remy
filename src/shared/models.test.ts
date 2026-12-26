import { expect, test } from "bun:test";
import { modelArgs, sessionModel } from "./models";

test("each kind of session has Remy's model and effort by default", () => {
  for (const step of ["implement", "fix", "review"])
    expect(sessionModel(step)).toEqual({ model: "opus", effort: "high" });
  for (const step of ["verify", "verify-local", "verify-dev"])
    expect(sessionModel(step)).toEqual({ model: "opus", effort: "medium" });
  for (const step of ["resolve", "coordinator"])
    expect(sessionModel(step)).toEqual({ model: "sonnet", effort: "medium" });
  // A step a repo names itself gets the judgment default.
  expect(sessionModel("release-check")).toEqual({ model: "opus", effort: "high" });
});

test("a repo's models beat yours, which beat Remy's, a field at a time", () => {
  const yours = { review: { model: "sonnet" }, "verify-dev": { effort: "low" as const } };
  const repo = { review: { effort: "max" as const } };
  expect(sessionModel("review", repo, yours)).toEqual({ model: "sonnet", effort: "max" });
  expect(sessionModel("review", { review: { model: "fable" } }, yours).model).toBe("fable");
  // A step neither names falls through to Remy's.
  expect(sessionModel("fix", repo, yours)).toEqual({ model: "opus", effort: "high" });
  expect(sessionModel("verify-dev", repo, yours)).toEqual({ model: "opus", effort: "low" });
  expect(sessionModel("implement", undefined, { implement: { model: "claude-opus-5-5" } })).toEqual({
    model: "claude-opus-5-5",
    effort: "high",
  });
});

test("a layer's default covers the steps it doesn't name, ahead of the layers below it", () => {
  const yours = { default: { model: "sonnet" }, review: { effort: "low" as const } };
  expect(sessionModel("verify-dev", undefined, yours)).toEqual({ model: "sonnet", effort: "medium" });
  expect(sessionModel("review", undefined, yours)).toEqual({ model: "sonnet", effort: "low" });
  // The repo's default beats what you set for the step.
  expect(sessionModel("review", { default: { effort: "max" } }, yours)).toEqual({ model: "sonnet", effort: "max" });
});

test("a session starts with its model and effort, unless the command already names them", () => {
  expect(modelArgs({ model: "opus", effort: "high" })).toEqual(["--model", "opus", "--effort", "high"]);
  expect(modelArgs({ model: "sonnet", effort: "medium" }, ["--model", "opus"])).toEqual(["--effort", "medium"]);
  expect(modelArgs({ model: "sonnet", effort: "medium" }, ["--effort=max", "--resume"])).toEqual(["--model", "sonnet"]);
});
