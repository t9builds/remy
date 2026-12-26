/** The shape of ~/.remy/config.json. Extensions read it as `remy.config`; config/config.ts loads and saves it. */
import type { Level, SessionModels } from "./factory";

export type Transport = "poll" | "socket";

/** Which sessions report to a workspace. */
export type Routing = {
  /** Short label, e.g. "work" or "personal". Names the keychain entries and state file. */
  name: string;
  /** GitHub repos whose sessions report here, as "owner/name"; `*` matches anything, e.g. "acme-corp/*". Follows a repo into its worktrees. */
  repos?: string[];
  /** Sessions whose folder is under one of these report here. */
  paths?: string[];
};

export type MessengerKind = "slack" | "telegram";

export type SlackSettings = {
  /** Your Slack member ID (U…) in this workspace. Only messages from this user reach the coordinator. */
  userId: string;
  /**
   * How remy reads your DMs. "poll" works when teammates share the Slack app.
   * "socket" (Socket Mode) is instant but only for an app nobody else runs remy with:
   * Slack hands each event to any one open connection.
   */
  transport: Transport;
  /** Default repo per Slack channel for tasks started from a thread, e.g. { "bugs": "api" }. Repo as for `remy spawn --repo`. */
  channelRepos?: Record<string, string>;
  /**
   * Slack app IDs (A…) whose posts as you count as yours. Slack marks a message an app posts with your token as the
   * app's, and Remy ignores those unless the app is listed here; verify-remy drives Slack through its own app this way.
   */
  trustedApps?: string[];
};

/** Your private chat with your own Telegram bot. A bot serves one remy: Telegram hands its updates to a single reader. */
export type TelegramSettings = {
  /** Your Telegram user ID. Only messages from this user reach the coordinator; it is also the chat remy writes to. */
  userId: number;
};

/**
 * With Slack and Telegram both connected:
 * - "mirror": everything goes to both, and what you write in one shows in the other.
 * - "pings": everything goes to `main`; the other gets only questions and permission prompts.
 * - "follow": messages go to whichever you last wrote from (`main` until you have).
 */
export type BothMode = "mirror" | "pings" | "follow";

/** Remy's phases of a PR, in order, each mapped to a Linear workflow state by name. */
export type LinearPhase = "working" | "review" | "merged" | "done" | "closed";

/**
 * Track your PRs in Linear (extensions/linear/): each PR a session of yours opens gets an issue, found or created and
 * assigned to you, and Remy moves it forward as the PR and its factory run go. The API key is the workspace's
 * `linear` token (`remy setup`).
 */
export type LinearSettings = {
  /** Key of the team new issues are created in, e.g. "ENG". */
  team: string;
  /**
   * The workflow state for each phase, by name. Defaults: working "In Progress" (a draft PR), review "In Review"
   * (ready, or in the factory), merged: none (stays in review until the factory is through), done "Done", closed
   * "Canceled" (closed unmerged; only for an issue Remy created, a found one stays). "" leaves the issue where it is in that phase; a name the team lacks is skipped.
   */
  states?: Partial<Record<LinearPhase, string>>;
};

/**
 * Start the factory on your own new PRs without `remy factory start` (extensions/factory/auto-pickup.ts, ADR-0018):
 * every poll, each open PR you authored in the last `maxAgeHours`, in a factory repo of `extensions.repos`, gets a
 * run that reports to this workspace. The block turns it on; `enabled: false` or a ~/.remy/autopickup-disabled file
 * turns it off.
 */
export type AutoPickupSettings = {
  /** Default true: the block's presence turns auto-pickup on. */
  enabled?: boolean;
  /** GitHub logins whose PRs are picked up. Default: the login `gh` is signed in as. */
  authors?: string[];
  /** GitHub repos to watch, as "owner/name", each in `extensions.repos`. Default: every repo there with a `.remy/factory.ts`. */
  repos?: string[];
  /** Only PRs opened less than this many hours ago are picked up, so older ones never start on their own. Default 24. */
  maxAgeHours?: number;
  /** Leave drafts until they're marked ready (inside the window). Default true. */
  skipDrafts?: boolean;
  /** Minutes between looks at GitHub. Default 5. */
  pollIntervalMinutes?: number;
};

/** Where remy talks to you about a set of sessions: Slack, Telegram, or both. */
export type Workspace = Routing & {
  slack?: SlackSettings;
  telegram?: TelegramSettings;
  /** Track this workspace's PRs in Linear. */
  linear?: LinearSettings;
  /** Start the factory on your own new PRs on its own, reporting here. */
  autoPickup?: AutoPickupSettings;
  /** How Slack and Telegram work together when both are set. Default "mirror". */
  both?: BothMode;
  /** The app that gets everything with "pings", and that "follow" starts with. Default "slack". */
  main?: MessengerKind;
};

/**
 * Start agents as T3 Code threads on this machine instead of `claude --bg` (t3/, ADR-0025), so you can open and steer
 * them in T3. The block turns it on; `enabled: false` turns it off, and agents already in T3 stay tracked.
 */
export type T3Settings = {
  /** Default true: the block's presence turns it on. */
  enabled?: boolean;
  /**
   * Has to be true. T3's command starts every thread on this machine with full access and has no option for less, so
   * `spawnPermissionMode` doesn't apply here; saying so keeps that from happening unnoticed. It does on `machines`.
   */
  fullAccess: boolean;
  /**
   * Machines linked to this one in T3, by the name T3 shows, most preferred first. An agent starts on the first that
   * answers, isn't short of memory, CPU or disk and has the repo, else on this one. Needs `remy t3 login` (ADR-0026).
   */
  machines?: string[];
};

export type Config = {
  workspaces: Workspace[];
  /** Folders that hold your repos; `remy spawn --repo <name>` looks here. */
  repoRoots: string[];
  /** Prompt sent to a spawned agent. `{task}` is replaced with the task text. */
  spawnTemplate: string;
  /** Permission mode for spawned agents. */
  spawnPermissionMode: string;
  /** Create a git worktree for each spawned agent (`claude -w`). */
  spawnWorktree: boolean;
  /** Start agents as T3 Code threads. */
  t3?: T3Settings;
  /** Minutes between change digests. */
  digestMinutes: number;
  /** Session name of the coordinator itself. */
  coordinatorName: string;
  /**
   * Context-window percentage (1–100) at which the coordinator compacts, passed as `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`.
   * 0 keeps Claude Code's default; a value already set in the shell wins.
   */
  coordinatorCompactPct: number;
  /** Reacting with this emoji (Slack name, no colons) to a message starts a task, like mentioning the bot. */
  triggerEmoji: string;
  /** Seconds between looks at the sessions and their PRs, which raise extension events; also the `tick` interval. */
  tickSeconds: number;
  /**
   * The most you allow your own Remy to do with a change (ADR-0006): "notify", "verify", "merge", "deploy-dev" or
   * "deploy-prod". A repo's factory.ts sets the most its team allows; the lower of the two applies.
   */
  autonomy: Level;
  /** Factory agents (verifiers, checks) running at once, on your subscription. */
  maxFactoryAgents: number;
  /**
   * Model and effort for the sessions Remy starts, by step: "implement", "coordinator", a factory step's name, "fix",
   * "resolve", or "default" for the rest. Over Remy's defaults (shared/models.ts); a repo's factory.ts `models` beats
   * these. E.g. `{ "verify-dev": { model: "sonnet" }, "default": { effort: "high" } }`.
   */
  models?: SessionModels;
  /** Extensions beyond your own in ~/.remy/extensions (extension-host/load.ts). */
  extensions?: {
    /** Repos whose .remy/extensions run in your daemon: paths, or names under `repoRoots`. */
    repos?: string[];
    /** npm packages installed in ~/.remy. */
    packages?: string[];
    /** Extensions not to load, by name: a built-in ("merged-cleanup", "slack-tasks", "agent-updates", "queue", "factory", "linear"), a file name, "<repo>/<file>" or a package. */
    disabled?: string[];
  };
};
