/**
 * Finds task triggers in the channels the bot is a member of: the owner mentioning the bot (top level or in a
 * thread) or reacting with the trigger emoji. Only the owner's own mentions and reactions count, so teammates
 * sharing the Slack app never pick up each other's tasks.
 *
 * Polling only: thread replies aren't in conversations.history, so each scan reads the latest top-level messages
 * and fetches replies only for threads whose latest_reply moved. Reactions on replies come from reactions.list.
 * The first scan of a channel only records where things stand, so nothing from before the start triggers.
 *
 * A trigger goes into `undelivered` before its task starts and leaves once the task_request is out, so the cursors
 * moving past it never lose it: a look that times out, a failed start, or a daemon stopped mid-look retries it.
 */
import { fromUser, isTransient, type Slack, type SlackMessage } from "./client";

export type WatchState = {
  /** Per channel: newest top-level ts seen, and per thread root the last reply ts read. */
  channels: Record<string, { since: string; threads: Record<string, string> }>;
  /**
   * "channel:ts" of messages already acted on → when. Kept for good: an emoji stays on its message, and one that comes
   * back into view (say, after a newer message is deleted) would start its task again.
   * shortcut: about 40 bytes per trigger, never dropped; cap it if a state file ever holds tens of thousands.
   */
  handled: Record<string, number>;
  /** reactions.list has been read once (its first read only records). */
  reactionsBaseline?: boolean;
  /** Triggers whose task hasn't started yet (a Slack read timed out, say); each scan tries them again, for a day. */
  undelivered?: Trigger[];
};

export type Trigger = {
  channel: string;
  channelName: string;
  message: SlackMessage;
  root: string;
  kind: "mention" | "reaction";
};

type WatchSlack = Pick<Slack, "memberChannels" | "recent" | "replies" | "reactedBy">;

export class ChannelWatcher {
  private channels: { id: string; name: string }[] = [];
  private channelsAt = 0;
  private reactionsOff = false;

  constructor(
    private slack: WatchSlack,
    private opts: {
      me: string;
      trustedApps?: string[];
      bot: string;
      emoji: string;
      state: WatchState;
      /** Threads that already have a task; Remy reads those itself. */
      isTracked: (channel: string, root: string) => boolean;
      onTrigger: (t: Trigger) => Promise<void>;
      /** Write the state file; after a delivery, so a restart doesn't send its task_request again. */
      save: () => void;
      log: (...a: unknown[]) => void;
    },
  ) {}

  async scan() {
    const { state } = this.opts;
    for (const t of [...(state.undelivered ?? [])]) await this.deliver(t);
    if (Date.now() - this.channelsAt > 10 * 60_000) {
      this.channels = await this.slack.memberChannels();
      this.channelsAt = Date.now();
    }
    for (const ch of this.channels) await this.scanChannel(ch);
    if (!this.reactionsOff) await this.scanReactions();
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: debt from before the limit (complexity 27); don't add to it
  private async scanChannel(ch: { id: string; name: string }) {
    const msgs = await this.slack.recent(ch.id, 100);
    const prev = this.opts.state.channels[ch.id];
    const cs = prev ?? { since: "0", threads: {} };
    const threads: Record<string, string> = {};
    for (const m of msgs) {
      if (!prev) {
        // First look: record, don't act.
        if (m.latest_reply) threads[m.ts] = m.latest_reply;
        if (this.hasMyEmoji(m)) this.opts.state.handled[`${ch.id}:${m.ts}`] = Date.now();
        continue;
      }
      // A reply sent "also to the channel" shows up here too; it belongs to its thread.
      if (m.ts > cs.since) await this.consider(ch, m, m.thread_ts ?? m.ts);
      if (this.hasMyEmoji(m)) await this.fire(ch, m, m.thread_ts ?? m.ts, "reaction");
      const seen = cs.threads[m.ts] ?? m.ts;
      threads[m.ts] = seen;
      if (m.latest_reply && m.latest_reply > seen && !this.opts.isTracked(ch.id, m.ts)) {
        for (const r of await this.slack.replies(ch.id, m.ts, seen)) {
          threads[m.ts] = r.ts;
          await this.consider(ch, r, m.ts);
        }
      }
    }
    const newest = msgs.at(-1)?.ts;
    this.opts.state.channels[ch.id] = {
      since: newest && newest > cs.since ? newest : cs.since === "0" ? (Date.now() / 1000).toFixed(6) : cs.since,
      threads,
    };
  }

  private async scanReactions() {
    let items: Awaited<ReturnType<WatchSlack["reactedBy"]>>;
    try {
      items = await this.slack.reactedBy(this.opts.me, 20);
    } catch (e: any) {
      if (isTransient(e)) return this.opts.log("reactions.list failed, the next look retries it:", e?.message ?? e);
      // Without reactions:read (or if Slack refuses it for a bot token) the emoji still works on top-level messages.
      this.reactionsOff = true;
      this.opts.log("reactions.list unavailable; the emoji trigger works on top-level messages only:", e?.message ?? e);
      return;
    }
    const baseline = !this.opts.state.reactionsBaseline;
    for (const { channel, message } of items) {
      const ch = this.channels.find((c) => c.id === channel);
      if (!ch || !this.hasMyEmoji(message)) continue;
      if (baseline) this.opts.state.handled[`${channel}:${message.ts}`] = Date.now();
      else await this.fire(ch, message, message.thread_ts ?? message.ts, "reaction");
    }
    this.opts.state.reactionsBaseline = true;
  }

  private async consider(ch: { id: string; name: string }, m: SlackMessage, root: string) {
    if (!fromUser(m, this.opts.me, this.opts.trustedApps)) return;
    if (!m.text?.includes(`<@${this.opts.bot}`)) return;
    if (this.opts.isTracked(ch.id, root))
      return this.opts.log(`mention ${ch.id}/${m.ts} is in a thread Remy follows; its thread reader passes it on`);
    await this.fire(ch, m, root, "mention");
  }

  private async fire(ch: { id: string; name: string }, message: SlackMessage, root: string, kind: Trigger["kind"]) {
    const key = `${ch.id}:${message.ts}`;
    if (this.opts.state.handled[key]) return;
    this.opts.state.handled[key] = Date.now();
    if (kind === "reaction" && this.opts.isTracked(ch.id, root)) return; // that thread already has a task
    const t: Trigger = { channel: ch.id, channelName: ch.name, message, root, kind };
    // Saved before the task starts: the state file may be written (by the DM poll) while it does.
    this.opts.state.undelivered = [...(this.opts.state.undelivered ?? []), t];
    this.opts.log(`${kind} ${ch.id}/${message.ts} in thread ${root}: starting its task`);
    await this.deliver(t);
  }

  /** Start `t`'s task; it stays undelivered when that fails, for a day from when the watcher first saw it. */
  private async deliver(t: Trigger) {
    const { state, log } = this.opts;
    const where = `${t.kind} ${t.channel}/${t.message.ts}`;
    try {
      await this.opts.onTrigger(t);
    } catch (e: any) {
      const stale = Date.now() - (state.handled[`${t.channel}:${t.message.ts}`] ?? 0) > 24 * 3600_000;
      if (!stale) return log(`${where}: task not started, the next look retries it:`, e?.message ?? e);
      log(`${where}: task not started for a day, giving up:`, e?.message ?? e);
    }
    state.undelivered = state.undelivered?.filter((x) => x !== t);
    if (!state.undelivered?.length) delete state.undelivered;
    this.opts.save();
  }

  private hasMyEmoji(m: SlackMessage) {
    return !!m.reactions?.some((r) => r.name === this.opts.emoji && r.users?.includes(this.opts.me));
  }
}
