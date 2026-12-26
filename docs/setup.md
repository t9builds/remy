# Setup

The [README](../README.md#quick-start) has the short version. This page has the details: workspaces, the Slack app, the Telegram bot, and keeping the daemon running.

## Requirements

- macOS or Linux, Claude Code 2.1.224+, [Bun](https://bun.sh), `gh` logged in
- Claude Team/Enterprise: an admin turns on **Channels** (Organization settings → Claude Code → Channels)
- A Slack app with a bot user (an existing app works), or a Telegram bot of your own, or both

## What `remy setup` asks

`remy setup` walks you through it: your repo folders, the prompt for spawned agents and the digest interval, then each workspace. For a workspace you pick Slack or Telegram and which repos or folders report there. Then either your Slack member ID (Slack → profile → ⋮ → Copy member ID), how to read your DMs and the bot token, or your Telegram bot token and a pairing message. Tokens are checked with Slack or Telegram before they're saved to the macOS keychain (`~/.remy/*-token.<workspace>` on Linux). Setup sends you a test message in each workspace, installs `~/.local/bin/remy` and ends with `remy doctor`. `remy setup <workspace>` edits one workspace.

`remy start` starts the daemon if it isn't running, then opens the coordinator. Accept the development-channel warning; custom channels need it during the research preview. Keep the terminal open. If one workspace is broken (say a Slack app still waiting for approval), Remy starts with the ones that work, warns you, and sends the broken one's sessions to a working workspace until you fix it (`remy setup <workspace>`, then `remy start`).

## Workspaces

A workspace is where Remy talks to you about a set of sessions: in Slack, in Telegram, or both. You can have several, for example "work" and "personal". Each session reports to one workspace: give a workspace `repos` (GitHub `owner/name`, `*` allowed) or `paths` (folders), and the workspace with neither gets everything else. Repo matching follows a repo into its worktrees, wherever they live. One coordinator serves all workspaces.

### Slack and Telegram together

A workspace with both apps works in one of three ways (`both` in the config):

| Mode | What happens |
|---|---|
| `mirror` (default) | Everything goes to both. What you write in one shows up in the other, so both read as the same conversation. Answer from either. |
| `pings` | Everything goes to the `main` app. The other gets only questions and permission prompts, so your phone buzzes when an agent needs you. |
| `follow` | Messages go to whichever app you last wrote from (`main` until you have). |

A question answered in one app stops counting as open in the other. If one of the two apps is broken (say a Slack app still waiting for approval), the workspace keeps working through the other.

A Slack workspace also picks how remy reads your DMs:

| Transport | Use when | Delay | Slack app setup |
|---|---|---|---|
| `poll` | Teammates share the Slack app | 4–15 s | Bot scopes only |
| `socket` | Only you run remy with this app | Instant | Bot scopes + Socket Mode + app-level token |

Socket Mode can't serve a shared app: Slack hands each event to any one open connection, so your DM could land on a teammate's laptop.

### Slack app

At api.slack.com/apps → your app (an existing app works):

1. **OAuth & Permissions** → **Bot Token Scopes**: `chat:write`, `im:history`, `im:read`, `im:write`. Reinstall the app and copy the bot token (`xoxb-…`).
2. **App Home** → turn on the **Messages Tab** and allow users to send messages.
3. For tasks from channel threads, also add `channels:read`, `groups:read`, `channels:history`, `groups:history`, `reactions:read`, `reactions:write`, `users:read` and `files:read`, then `/invite` the bot to the channels you want to use it in. `remy doctor` lists what's missing.
4. For `socket` only:
   - **Socket Mode** → enable.
   - **Basic Information** → **App-Level Tokens** → create one with `connections:write` (`xapp-…`).
   - **Event Subscriptions** → enable → **Subscribe to bot events** → `message.im`.

With `poll`, remy adds no event subscriptions and doesn't need Socket Mode, so anything the app already does (for example posting alerts through incoming webhooks) keeps working. Several people can share one app in `poll` mode: each remy reads only its owner's DM. Anyone holding the bot token can read every DM with the bot, so share it only within a trusted team.

### Telegram bot

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and pick a name. It replies with a token (`123456789:AA…`).
2. Run `remy setup`, choose `telegram` for the workspace and paste the token.
3. Setup asks you to open the bot and press **Start**. It reads that first message to learn your Telegram ID, so only you can talk to your remy.

Make a new bot for remy. Telegram gives a bot's messages to one program only, so a bot can't be shared with teammates, the Telegram channel plugin or another remy. Anyone can find a bot and write to it; remy ignores everyone but you.

## The daemon

Slack, Telegram, session events, the waiting list, the merged/ended notices and closing merged agents live in `remy daemon`, a background process that keeps running when the coordinator exits, restarts or compacts. Messages that arrive while the coordinator is down wait in the daemon, across its own restarts too, and reach the coordinator when it's back.

`remy start` starts the daemon in the background when none is running, and restarts it when the plugin was updated or the config changed since it started. `remy setup` stops it while you set up, `remy daemon stop` stops it, and `remy doctor` shows whether it's running. Its log is `~/.remy/daemon.log`.

## Run the daemon as a service

To keep the daemon up across logins and crashes, let launchd or systemd run it. Both use the `~/.local/bin/remy` command that `remy setup` installs, which always runs the installed plugin, and the `PATH` of the shell you run this in, so `bun`, `claude` and `gh` are found.

macOS (launchd):

```sh
cat > ~/Library/LaunchAgents/remy.daemon.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>remy.daemon</string>
  <key>ProgramArguments</key><array><string>$HOME/.local/bin/remy</string><string>daemon</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string><key>REMY_DAEMON_SERVICE</key><string>1</string></dict>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>$HOME/.remy/daemon.log</string>
  <key>StandardErrorPath</key><string>$HOME/.remy/daemon.log</string>
</dict>
</plist>
EOF
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/remy.daemon.plist
```

Restart it after an update with `launchctl kickstart -k gui/$(id -u)/remy.daemon`; remove it with `launchctl bootout gui/$(id -u)/remy.daemon`.

Linux (systemd user service):

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/remy.service <<EOF
[Unit]
Description=Remy daemon

[Service]
ExecStart=%h/.local/bin/remy daemon
Environment=PATH=$PATH REMY_DAEMON_SERVICE=1
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload && systemctl --user enable --now remy
```

Restart it after an update with `systemctl --user restart remy`. To keep it running while you're logged out, run `loginctl enable-linger`.

`remy start` restarts a service's daemon through the service. `remy daemon stop` and `remy setup` stop it cleanly, so the service leaves it stopped until you restart it or log in again; `remy start` meanwhile starts one of its own.
