import { expect, test } from "bun:test";
import { agent, modelErrors, validate } from "./factory";

test("models with a misspelled effort, a flag-like model or an unknown setting are rejected", () => {
  expect(modelErrors("models", undefined)).toEqual([]);
  expect(
    modelErrors("models", { review: { model: "opus", effort: "high" }, fix: { model: "opus[1m]" }, default: {} }),
  ).toEqual([]);
  expect(modelErrors("models", { review: { effort: "hihg" } })).toEqual([
    "models.review.effort is one of low, medium, high, xhigh, max",
  ]);
  for (const model of ["", "--dangerously-skip-permissions", "opus high", 4])
    expect(modelErrors("models", { review: { model } })).toEqual([
      'models.review.model is a model alias or name, like "opus" or "claude-opus-5-5"',
    ]);
  expect(modelErrors("models", { review: { modle: "opus" } })).toEqual([
    'models.review: unknown setting "modle"; it takes model and effort',
  ]);
  expect(modelErrors("models", { review: "opus" })).toEqual([
    'models.review: an object like { model: "opus", effort: "high" }',
  ]);
  expect(modelErrors("models", ["opus"])).toEqual(["models: an object of step name → { model, effort }"]);
});

test("a repo's factory.ts sets models only for the sessions its factory starts", () => {
  const steps = [agent("review", { skill: "/remy:review" }), agent("verify-dev", { skill: "/remy:verify" })];
  const models = { review: { effort: "max" as const }, fix: { model: "sonnet" }, resolve: {}, default: {} };
  expect(validate({ steps, models })).toEqual([]);
  expect(validate({ steps, models: { implement: { model: "sonnet" } } })).toEqual([
    'models.implement: no agent step "implement"; a factory sets models for its agent steps, "fix", "resolve" and "default"',
  ]);
  expect(validate({ steps, models: { "verify-dev": { effort: "huge" } } } as never)).toEqual([
    "models.verify-dev.effort is one of low, medium, high, xhigh, max",
  ]);
});
