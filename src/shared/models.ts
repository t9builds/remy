/**
 * The model and effort of each session Remy starts (ADR-0019): Remy's defaults by step, and the order overrides apply
 * in. Every session gets both flags, so none runs on whatever the machine's Claude Code happens to default to.
 */
import type { Effort, SessionModel, SessionModels } from "../sdk/factory";

const JUDGMENT = { model: "opus", effort: "high" } as const;
const CHECKS = { model: "opus", effort: "medium" } as const;
const CHORE = { model: "sonnet", effort: "medium" } as const;

/** Remy's defaults, by the step name a session is started for. */
const DEFAULT_MODELS = {
  /** An agent you or the coordinator start (`remy spawn`, a Slack task, a fix offer): it builds the change. */
  implement: JUDGMENT,
  /** The fixer, on red CI or a failed step. */
  fix: JUDGMENT,
  review: JUDGMENT,
  /** Running the change and reading what it does: needs care, less deliberation. Remy's own pipeline calls it "verify". */
  verify: CHECKS,
  "verify-local": CHECKS,
  "verify-dev": CHECKS,
  /** The conflict resolver: merges or rebases the base in and runs the checks. */
  resolve: CHORE,
  /** Relays messages and starts agents; the judgment work is the agents'. */
  coordinator: CHORE,
  /** Any step a repo names itself, such as a release check: judgment, until a repo or you say otherwise. */
  default: JUDGMENT,
} satisfies Record<string, Required<SessionModel>>;

/**
 * What a session for `step` runs on. Each layer, highest first, is looked up by the step's name and then its
 * "default", a field at a time, and a field it leaves out falls through: the repo's factory.ts, your config, Remy's.
 */
export function sessionModel(step: string, ...layers: (SessionModels | undefined)[]): Required<SessionModel> {
  const order = [...layers, DEFAULT_MODELS as SessionModels].flatMap((l) => [l?.[step], l?.default]);
  const pick = <K extends keyof SessionModel>(k: K) => order.find((m) => m?.[k] !== undefined)?.[k];
  return { model: pick("model") as string, effort: pick("effort") as Effort };
}

/** The `claude` flags for `m`, leaving out any that `own` (options the user gave) already sets. */
export function modelArgs(m: Required<SessionModel>, own: string[] = []) {
  const has = (flag: string) => own.some((a) => a === flag || a.startsWith(`${flag}=`));
  return [...(has("--model") ? [] : ["--model", m.model]), ...(has("--effort") ? [] : ["--effort", m.effort])];
}
