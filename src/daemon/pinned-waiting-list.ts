/** The pinned "waiting on you" message the daemon keeps in each workspace. */
import type { Messenger } from "../messengers/messenger";
import type { WaitingEntry } from "../sdk/extension";
import type { SessionView, Snapshot } from "../sessions/snapshot";
import { formatWaitingList, type WaitingItem, waitingListOf } from "../sessions/waiting-list";

/**
 * Show `text` in the message `prev` points to, or post and pin a new one when that message is gone. Returns what to
 * remember: still `prev` after an edit that failed for another reason (offline, rate limited) or a failed post, so the
 * next refresh retries.
 */
export async function showWaitingList(
  m: Messenger,
  prev: { id: string; text: string } | undefined,
  text: string,
  log: (...a: unknown[]) => void,
) {
  if (prev?.text === text) return prev;
  if (prev) {
    try {
      await m.update(prev.id, text);
      return { id: prev.id, text };
    } catch (e: any) {
      const why = String(e?.message ?? e);
      const failed = failedEdits(e);
      if (!failed.length) return { id: prev.id, text };
      // Post anew only once no app is merely out of reach: it would miss the new message and keep a stale one.
      if (!failed.every((x) => MESSAGE_GONE.test(x))) {
        log("waiting list edit failed, will retry", why);
        return prev;
      }
      log("waiting list message gone, posting a new one", why);
    }
  }
  try {
    const id = await m.post(text);
    await m.pin?.(id).catch((e: any) => log("waiting list pin failed", e?.message ?? e));
    return { id, text };
  } catch (e: any) {
    log("waiting list post failed, will retry", e?.message ?? e);
    return prev;
  }
}

/** Why each app didn't take an edit (a Fanout throws them together); one that already shows the text needs nothing. */
const failedEdits = (e: unknown): string[] =>
  (e instanceof AggregateError ? e.errors : [e])
    .map((x) => String(x?.message ?? x))
    .filter((why) => !/message is not modified/i.test(why));

/** Errors that mean the message can't be edited any more: Telegram's, then Slack's. */
const MESSAGE_GONE = /message to edit not found|message can't be edited|message_not_found|cant_update_message/i;

/** The workspace's list, with only its own sessions, and what extensions put on it. */
export function composeWaitingList(
  snap: Snapshot,
  workspace: string,
  entries: WaitingEntry[],
  workspaceOf: (s: SessionView) => string,
) {
  const sessions = snap.sessions.filter((s) => workspaceOf(s) === workspace);
  // An extension's entry about a session replaces the session's own line.
  const claimed = new Set(entries.flatMap((e) => (e.session ? [e.session] : [])));
  const fromExtensions: WaitingItem[] = entries.flatMap((e) => {
    if (e.hide) return [];
    const of = e.session ? sessions.find((s) => s.name === e.session) : undefined;
    const where = e.workspace ?? (of ? workspace : undefined);
    if (where && where !== workspace) return [];
    return [
      {
        session: e.label,
        sessionId: `extension:${e.key}`,
        cwd: "",
        rank: e.rank,
        why: e.why,
        action: e.action,
        pr: e.url,
      },
    ];
  });
  // Stable: within a rank, sessions first, then extensions' entries in the order they came. A session's own
  // question stays even when an extension speaks for its PR.
  const own = waitingListOf({ ...snap, sessions }).filter((it) => it.rank === 0 || !claimed.has(it.session));
  const items = [...own, ...fromExtensions].sort((a, b) => a.rank - b.rank);
  return formatWaitingList(items, sessions);
}
