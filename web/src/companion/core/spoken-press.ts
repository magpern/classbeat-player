// What a screen reader is told of this phone's own presses (spoken.ts). Pure. Each result waits
// until the region is free, and they are said in the order of the presses: a note of what a press
// did while it is still so and the link holds, a refusal or a missing answer until it is said,
// unless a press made later has worked. Equal ones wait as one, in the latest press's place. Pause's
// and Resume's notes are not said: the change of status says them (spoken-class.ts).
import { withWaiting } from "../../announce/queue.ts";
import type { Still } from "../../announce/queue.ts";
import type { Live, Pending } from "./session.ts";
import type { CompanionState } from "./state-check.ts";
import type { LiveScreen, Queued, Screen, Told } from "./spoken.ts";
import { doneWords, flashNotice } from "./words.ts";

/** Whether what the press did is so in a state that came after its answer. */
function shows(p: Pending, then: CompanionState, s: CompanionState): boolean {
  switch (p.action) {
    case "start":
      return s.status !== "not_started";
    case "nudge":
    case "undo_resync":
      return s.link.mode === "manual";
    case "skip":
      return p.skipTo === "song" ? s.link.mode === "following" : s.now.index === then.now.index;
    case "pause":
    case "resume":
      return false;
  }
}

/** `seq`: the state on screen at the answer, which cannot show yet what the press did. */
const noteStill = (p: Pending, seq: number, then: CompanionState): Still<Screen> => (screen) => {
  if (screen.page !== "live" || screen.live.gone) return false;
  const s = screen.live.state;
  return !!s && s.run === then.run && s.status !== "ended" && (s.seq <= seq || shows(p, then, s));
};

function withNote(queue: readonly Queued[], press: Pending, seq: number, s: CompanionState): readonly Queued[] {
  const words = doneWords(press, s);
  return withWaiting(queue, { kind: "note", key: words, words, still: noteStill(press, seq, s), order: press.at });
}

/**
 * A press that worked: the refusals of presses before it are not said, and its note waits. A skip's
 * next interval is known only from a state after its answer, so that one is kept until then; a
 * later such skip takes its place, since the interval it went to is left again.
 */
function workedSeen(t: Told, l: Live): Told {
  if (l.note?.kind !== "done" || l.note.press.id === t.noteId || !l.state) return t;
  const { press, seq } = l.note;
  const queue = t.queue.filter((w) => w.kind !== "refusal" || (w.order ?? 0) > press.at);
  const told: Told = { ...t, queue, noteId: press.id, workedAt: Math.max(t.workedAt, press.at) };
  if (press.action === "pause" || press.action === "resume") return told;
  if (press.action === "skip" && press.skipTo === "interval") return { ...told, skipped: { press, seq, run: l.state.run } };
  return { ...told, queue: withNote(queue, press, seq, l.state) };
}

/** The awaited interval's note, once a state after the answer names it. */
function skipSeen(t: Told, l: Live): Told {
  const s = l.state;
  if (!t.skipped || !s) return t;
  const { press, seq, run } = t.skipped;
  if (s.run !== run) return { ...t, skipped: null };
  return s.seq > seq ? { ...t, skipped: null, queue: withNote(t.queue, press, seq, s) } : t;
}

/** A new refusal or missing answer, shown or not, waits to be said. */
function refusalSeen(t: Told, l: Live): Told {
  const flash = l.notice;
  if (!flash || flash.kind === "done" || flash === t.flash) return t;
  if (flash.press.at <= t.workedAt) return { ...t, flash };
  const words = flashNotice(flash);
  const still: Still<Screen> = (s) => s.page === "live" && s.live.notice === flash;
  return { ...t, flash, queue: withWaiting(t.queue, { kind: "refusal", key: words, words, still, order: flash.press.at }) };
}

/**
 * What the session says of the presses, noted whether or not the region is free. Once the link is
 * lost, or a plate stands for the class, the notes that wait are dropped, and an awaited skip.
 */
export function pressSeen(t: Told, screen: LiveScreen): Told {
  const { live, view } = screen;
  const told = refusalSeen(skipSeen(workedSeen(t, live), live), live);
  const cut = live.conn !== "open" || !live.hostIn || view.kind === "lost";
  const queue = told.queue.filter((w) => w.kind !== "note" || (!cut && w.still(screen)));
  return { ...told, queue, skipped: cut ? null : told.skipped };
}

/**
 * The result that is next in the order of the presses, or none while a press made before it has
 * still to be answered, or its skip to be named by a state.
 */
export function firstResult(t: Told, live: Live): Queued | undefined {
  let first: Queued | undefined;
  for (const w of t.queue) if ((w.kind === "note" || w.kind === "refusal") && (!first || (w.order ?? 0) < (first.order ?? 0))) first = w;
  if (!first) return undefined;
  const before = first.order ?? 0;
  const awaited = (t.skipped && t.skipped.press.at < before) || live.pending.some((p) => p.at < before);
  return awaited ? undefined : first;
}
