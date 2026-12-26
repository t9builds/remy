/**
 * Which folder may import which: the architecture in AGENTS.md, checked. `bun run deps` runs it; `bun run check`
 * includes it. Type-only imports count too, so the public SDK can't come to depend on internals by a `type` import.
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Import cycles make load order and testing fragile. Move what both sides need to the lower module.",
      from: {},
      to: { circular: true },
    },
    {
      name: "sdk-stands-alone",
      severity: "error",
      comment:
        "src/sdk/ is what extensions and factory.ts files import. It defines its own types and imports nothing else of Remy's.",
      from: { path: "^src/sdk/" },
      to: { path: "^src/", pathNot: "^src/sdk/" },
    },
    {
      name: "shared-is-a-leaf",
      severity: "error",
      comment:
        "src/shared/ is pure code that the core and the built-in extensions both use; it imports only shared/ and sdk/.",
      from: { path: "^src/shared/" },
      to: { path: "^src/", pathNot: "^src/(shared|sdk)/" },
    },
    {
      name: "extensions-use-the-sdk",
      severity: "error",
      comment:
        "A built-in extension acts through the Remy API like anyone's extension (ADR-0003): it imports sdk/, shared/ and its own files only. Need more? Add it to the API in sdk/extension.ts.",
      from: { path: "^src/extensions/", pathNot: "\\.test\\.ts$" },
      to: { path: "^src/", pathNot: "^src/(extensions|sdk|shared)/" },
    },
    {
      name: "extension-tests-use-the-host",
      severity: "error",
      comment:
        "An extension's tests may run it in a real ExtensionHost with the default config, and nothing else of the core.",
      from: { path: "^src/extensions/.+\\.test\\.ts$" },
      to: { path: "^src/", pathNot: ["^src/(extensions|sdk|shared|extension-host)/", "^src/config/config\\.ts$"] },
    },
    {
      name: "extensions-are-private",
      severity: "error",
      comment:
        "The core reaches built-in extensions only through the list in extensions/index.ts; the CLI commands that read the factory's files (factory, report, trace) are the exceptions.",
      from: { path: "^src/", pathNot: ["^src/extensions/", "^src/cli/commands/(factory|trace)\\.ts$"] },
      to: { path: "^src/extensions/", pathNot: "^src/extensions/index\\.ts$" },
    },
    {
      name: "messengers-are-adapters",
      severity: "error",
      comment:
        "Slack and Telegram stay behind the Messenger contract: messengers/ knows config, not sessions, the daemon or extensions.",
      from: { path: "^src/messengers/" },
      to: { path: "^src/", pathNot: "^src/(messengers|config|shared|sdk)/" },
    },
    {
      name: "sessions-are-the-domain",
      severity: "error",
      comment:
        "sessions/ is what Remy knows about Claude Code sessions and its agents in T3; it doesn't know which app the user talks through.",
      from: { path: "^src/sessions/" },
      to: { path: "^src/", pathNot: "^src/(sessions|t3|config|shared|sdk)/" },
    },
    {
      name: "t3-is-an-adapter",
      severity: "error",
      comment:
        "t3/ talks to T3 Code and knows threads, not agents or sessions: what a thread means to Remy is in sessions/.",
      from: { path: "^src/t3/" },
      to: { path: "^src/", pathNot: "^src/(t3|shared|sdk)/" },
    },
    {
      name: "t3-behind-sessions",
      severity: "error",
      comment:
        "T3 is optional: only sessions/ reaches it, `remy t3`, which signs in to it, and `remy doctor`, which checks it.",
      from: { path: "^src/", pathNot: ["^src/(t3|sessions)/", "^src/cli/(doctor|commands/t3)\\.ts$"] },
      to: { path: "^src/t3/" },
    },
    {
      name: "config-is-low",
      severity: "error",
      from: { path: "^src/config/" },
      to: { path: "^src/", pathNot: "^src/(config|shared|sdk)/" },
    },
    {
      name: "link-is-the-protocol",
      severity: "error",
      comment: "link/ is the socket protocol between the daemon and its clients, not either side's logic.",
      from: { path: "^src/link/" },
      to: { path: "^src/", pathNot: ["^src/(link|config|shared|sdk)/", "^src/messengers/messenger\\.ts$"] },
    },
    {
      name: "extension-host-runs-extensions",
      severity: "error",
      from: { path: "^src/extension-host/" },
      to: { path: "^src/", pathNot: ["^src/(extension-host|config|shared|sdk)/", "^src/extensions/index\\.ts$"] },
    },
    {
      name: "daemon-is-not-a-library",
      severity: "error",
      comment: "Only the CLI starts the daemon; nothing else imports it.",
      from: { path: "^src/", pathNot: "^src/(daemon/|cli/|cli\\.ts$)" },
      to: { path: "^src/daemon/" },
    },
    {
      name: "cli-is-not-a-library",
      severity: "error",
      comment: "cli/ and the two entrypoints are leaves: put shared logic where its domain is.",
      from: { path: "^src/", pathNot: "^src/(cli/|cli\\.ts$)" },
      to: { path: "^src/(cli/|cli\\.ts$|channel\\.ts$)" },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^(dist|node_modules)/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
    },
  },
};
