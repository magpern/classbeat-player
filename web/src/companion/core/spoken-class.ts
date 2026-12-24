// What a screen reader is told on the class view (spoken.ts). Pure. One thing is said at a time,
// and only what is said counts as told: what waits is said at the next draw, if it is still so.
// Nothing here asks who made a change, since no message says: a change of status is told as it
// shows, so this phone's Pause and Resume are heard that way and their notes are not said.
import { LIVE_FOR_MS, isLive, isResuming } from "./session.ts";
import type { Live, Pending } from "./session.ts";
import type { CompanionState } from "./state-check.ts";
import type { LiveScreen, Screen, Step, There, Told } from "./spoken.ts";
import type { RunView } from "./view.ts";
import { flashNotice, joined } from "./words.ts";

export const HOLDING = "Holding until the next song";
export const PAUSED = "Paused";
export const RESUMED = "Resumed";
export const NOT_LIVE = "Not live. Times are estimates.";
export const LIVE_AGAIN = "Live again";
export const COMPLETE = "Class complete";

type Status = CompanionState["status"];

const onLive = (check: (l: Live, at: number) => boolean): There["still"] => (s: Screen) => s.page === "live" && check(s.live, s.at);

/** A new refusal or missing answer, shown or not: each is said. */
export function refusalWords(t: Told, l: Live): Step | null {
  const flash = l.notice;
  if (!flash || flash === t.flash) return null;
  return { told: { ...t, flash }, say: { words: flashNotice(flash), still: onLive((now) => now.notice === flash) } };
}

/** The words of a change of status, or null where it has none. */
function statusWords(before: string, now: Status): string | null {
  if (now === "ended") return COMPLETE;
  if (now === "holding") return HOLDING;
  if (now === "paused") return PAUSED;
  return now === "running" && before === "paused" ? RESUMED : null;
}

/** The note to say: not Pause's or Resume's, and a skip's next interval only from a state after its answer. */
function noteToSay(t: Told, l: Live, s: CompanionState, view: RunView): { press: Pending; words: string } | null {
  if (view.top.note === null || l.note?.kind !== "done") return null;
  const { press, seq } = l.note;
  if (press.id === t.noteId || press.action === "pause" || press.action === "resume") return null;
  if (press.action === "skip" && press.skipTo === "interval" && s.seq <= seq) return null;
  return { press, words: view.top.note };
}

export function classWords(t: Told, { live: l, at }: LiveScreen, s: CompanionState, view: RunView): Step {
  const live = isLive(l, at);
  // While the page shows "Reconnecting", or once a plate has been said, until the class is live.
  const quiet = l.conn !== "open" || isResuming(l, at) || (t.lost !== null && !live);
  const shown = view.keys.kind === "keys" ? view.keys.notice : null;

  // The state the page opens on, and a new run's, is never told.
  const opened = t.run !== s.run || t.status === null;
  const before = opened ? s.status : (t.status as string);
  const change = before === s.status ? null : statusWords(before, s.status);
  const a = s.link.announcement;
  const warning = a ? `${s.run}:${a.kind}:${a.seconds}` : null;

  // What is passed without words counts as told; `quiet` leaves a change waiting.
  const base: Told = { ...t, run: s.run, status: change === null ? s.status : before, warning: warning === null ? null : t.warning };

  const changed = (words: string): Step => ({
    told: { ...base, status: s.status, lost: live ? null : base.lost, notLive: live || s.status === "ended" ? false : base.notLive },
    say: { words, still: onLive((now) => now.state?.run === s.run && now.state.status === s.status) },
  });

  if (change === COMPLETE) return changed(change);
  const refusal = refusalWords(base, l);
  if (refusal) return refusal;
  if (quiet) return { told: base, say: null };

  if (shown && !l.notice && warning !== null && warning !== t.warning) {
    return { told: { ...base, warning }, say: { words: joined(shown), still: onLive((now) => now.state?.run === s.run && now.state.link.announcement?.kind === a?.kind && now.state.link.announcement?.seconds === a?.seconds) } };
  }
  const note = noteToSay(t, l, s, view);
  if (note) return { told: { ...base, noteId: note.press.id }, say: { words: note.words, still: onLive((now) => now.note?.kind === "done" && now.note.press.id === note.press.id) } };
  if (change !== null) return changed(change);

  if (s.status === "ended") return { told: { ...base, notLive: false, lost: null }, say: null };
  if (live && (t.notLive || t.lost !== null)) return { told: { ...base, notLive: false, lost: null }, say: { words: LIVE_AGAIN, still: onLive(isLive) } };
  if (!t.notLive && at - l.stateAt > LIVE_FOR_MS) return { told: { ...base, notLive: true }, say: { words: NOT_LIVE, still: onLive((now, then) => !isLive(now, then)) } };
  return { told: base, say: null };
}
