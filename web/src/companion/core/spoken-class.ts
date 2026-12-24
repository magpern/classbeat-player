// What a screen reader is told on the class view (spoken.ts). Pure. What the page still shows is
// looked for when the region is free, and counts as told once it is written. A change of status,
// the end and each refusal wait (spoken-queue.ts), since they could be gone by then. Nothing here
// asks who made a change, since no message says: a change of status is told as it shows, so this
// phone's Pause and Resume are heard that way and their notes are not said.
import { LIVE_FOR_MS, isLive, isResuming } from "./session.ts";
import type { Live, Pending } from "./session.ts";
import type { CompanionState } from "./state-check.ts";
import type { LiveScreen, Next, Screen, Told } from "./spoken.ts";
import { firstOf, withWaiting, withoutStatus } from "./spoken-queue.ts";
import type { Still } from "./spoken-queue.ts";
import type { RunView } from "./view.ts";
import { flashNotice, joined } from "./words.ts";

export const HOLDING = "Holding until the next song";
export const PAUSED = "Paused";
export const RESUMED = "Resumed";
export const NOT_LIVE = "Not live. Times are estimates.";
export const LIVE_AGAIN = "Live again";
export const COMPLETE = "Class complete";

type Status = CompanionState["status"];

const onLive = (check: (l: Live, at: number) => boolean): Still => (s: Screen) => s.page === "live" && check(s.live, s.at);
const inStatus = (run: string, status: Status): Still => onLive((l) => l.state?.run === run && l.state.status === status);

/** A new refusal or missing answer, shown or not, waits to be said. */
export function refusalSeen(t: Told, l: Live): Told {
  const flash = l.notice;
  if (!flash || flash === t.flash) return t;
  return { ...t, flash, queue: withWaiting(t.queue, { kind: "refusal", words: flashNotice(flash), still: onLive((now) => now.notice === flash) }) };
}

/** The words of a change of status, or null where it has none. `heard`: the status last told. */
function statusWords(before: string, heard: string | null, now: Status): string | null {
  if (now === "ended") return COMPLETE;
  if (now === "holding") return HOLDING;
  if (now === "paused") return PAUSED;
  return now === "running" && (before === "paused" || heard === "paused") ? RESUMED : null;
}

/** The state on the class view: a change of status waits, and a gone warning is forgotten. */
export function classSeen(t: Told, s: CompanionState): Told {
  const seen: Told = { ...t, run: s.run, status: s.status, warning: s.link.announcement ? t.warning : null };
  // The state the page opens on, and a new run's, is never told.
  if (t.run !== s.run || t.status === null) return { ...seen, queue: withoutStatus(t.queue), heard: null };
  if (t.status === s.status) return seen;
  const words = statusWords(t.status, t.heard, s.status);
  if (words === null) return { ...seen, queue: withoutStatus(t.queue) };
  const kind = words === COMPLETE ? "end" : "status";
  return { ...seen, queue: withWaiting(withoutStatus(t.queue), { kind, words, still: inStatus(s.run, s.status) }) };
}

/** The note to say: not Pause's or Resume's, and a skip's next interval only from a state after its answer. */
function noteToSay(t: Told, l: Live, s: CompanionState, view: RunView): { press: Pending; words: string } | null {
  if (view.top.note === null || l.note?.kind !== "done") return null;
  const { press, seq } = l.note;
  if (press.id === t.noteId || press.action === "pause" || press.action === "resume") return null;
  if (press.action === "skip" && press.skipTo === "interval" && s.seq <= seq) return null;
  return { press, words: view.top.note };
}

/** The next words of the class view, in the order of their weight. */
export function classNext(t: Told, screen: LiveScreen, s: CompanionState, view: RunView): Next | null {
  const { live: l, at } = screen;
  const live = isLive(l, at);
  // While the page shows "Reconnecting", or once a plate has been said, until the class is live.
  if (l.conn !== "open" || isResuming(l, at) || (t.lost !== null && !live)) return null;

  const shown = view.keys.kind === "keys" ? view.keys.notice : null;
  const a = s.link.announcement;
  const warning = a ? `${s.run}:${a.kind}:${a.seconds}` : null;
  if (shown && !l.notice && warning !== null && warning !== t.warning) {
    const still = onLive((now) => now.state?.run === s.run && now.state.link.announcement?.kind === a?.kind && now.state.link.announcement?.seconds === a?.seconds);
    return { words: joined(shown), still, told: { ...t, warning } };
  }
  const note = noteToSay(t, l, s, view);
  if (note) {
    const still = onLive((now) => now.note?.kind === "done" && now.note.press.id === note.press.id);
    return { words: note.words, still, told: { ...t, noteId: note.press.id } };
  }
  const change = firstOf(t.queue, "status");
  if (change?.still(screen)) {
    const told: Told = { ...t, queue: withoutStatus(t.queue), heard: s.status, lost: live ? null : t.lost, notLive: live ? false : t.notLive };
    return { words: change.words, still: change.still, told };
  }
  if (s.status === "ended") return null;
  if (live && (t.notLive || t.lost !== null)) return { words: LIVE_AGAIN, still: onLive(isLive), told: { ...t, notLive: false, lost: null } };
  if (!t.notLive && at - l.stateAt > LIVE_FOR_MS) return { words: NOT_LIVE, still: onLive((now, then) => !isLive(now, then)), told: { ...t, notLive: true } };
  return null;
}
