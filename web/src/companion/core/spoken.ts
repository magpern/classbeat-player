// What a screen reader is told, and when (docs/design/companion.md, "What a screen reader is told";
// issue #1291). Pure: no DOM, no I/O, no clock. What was told and seen before, the screen now and
// this phone's own presses go in; the words, or nothing, come out, each once, at the change.
import { LIVE_FOR_MS, isLive, isResuming } from "./session.ts";
import type { Flash, Live, Pending } from "./session.ts";
import type { CompanionState } from "./state-check.ts";
import type { FieldError } from "./entry.ts";
import type { LiveView, RunView } from "./view.ts";
import { CONNECTING, flashNotice, lostWords } from "./words.ts";
import type { NoticeWords } from "./words.ts";

export const HOLDING = "Holding until the next song";
export const PAUSED = "Paused";
export const RESUMED = "Resumed";
export const NOT_LIVE = "Not live. Times are estimates.";
export const LIVE_AGAIN = "Live again";
export const COMPLETE = "Class complete";

export type Screen =
  | { readonly page: "entry"; readonly error: FieldError | null }
  | { readonly page: "live"; readonly live: Live; readonly view: LiveView; readonly at: number };

type Status = CompanionState["status"];

export interface Told {
  readonly error: FieldError | null;
  /** The class's status as last seen; null before the first state. */
  readonly status: Status | null;
  /** "Paused" or "Resumed", when the status itself was told. */
  readonly byStatus: string | null;
  /** The press whose note was told. */
  readonly noteId: string | null;
  /** The refusal or missing answer told. */
  readonly flash: Flash | null;
  /** The computer's warning told, until it goes away. */
  readonly warning: string | null;
  readonly connecting: boolean;
  /** The lost link told, until the class is live again. */
  readonly lost: "phone" | "host" | null;
  /** "Not live" was told and "Live again" not yet. */
  readonly notLive: boolean;
}

export const NOTHING_TOLD: Told = { error: null, status: null, byStatus: null, noteId: null, flash: null, warning: null, connecting: false, lost: null, notLive: false };

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

const joined = (w: NoticeWords): string => (w.detail ? `${w.head}. ${w.detail}` : w.head);

/** This phone pressed it, and its note says so (or will, at the answer). */
const byThisPhone = (l: Live, action: Pending["action"]): boolean =>
  l.pending.some((p) => p.action === action) || (l.note?.kind === "done" && l.note.press.action === action);

/** The words of a change of status, or null. Never for the first state. */
function statusWords(l: Live, before: Status | null, now: Status): string | null {
  if (before === null || before === now) return null;
  if (now === "ended") return COMPLETE;
  if (now === "holding") return HOLDING;
  if (now === "paused") return byThisPhone(l, "pause") ? null : PAUSED;
  if (now === "running" && before === "paused") return byThisPhone(l, "resume") ? null : RESUMED;
  return null;
}

/** The class view: the notices, the note, the status and whether it is live. */
function runWords(t: Told, l: Live, s: CompanionState, view: RunView, at: number): Spoken {
  const live = isLive(l, at);
  const shown = view.keys.kind === "keys" ? view.keys.notice : null;

  const change = statusWords(l, t.status, s.status);
  const byStatus = s.status === t.status ? t.byStatus : change === PAUSED || change === RESUMED ? change : null;

  const flash = shown && l.notice ? l.notice : null;
  const flashed = flash && flash !== t.flash ? flashNotice(flash) : null;

  const a = s.link.announcement;
  const id = a ? `${s.run}:${a.kind}:${a.seconds}` : null;
  const warned = shown && !l.notice && id !== null && id !== t.warning;
  const warning = id === null ? null : warned ? id : t.warning;

  const press = view.top.note !== null && l.note?.kind === "done" ? l.note.press : null;
  // A late answer to a pause or resume whose change of status was already told says nothing more.
  const toldAsStatus = (press?.action === "pause" && byStatus === PAUSED) || (press?.action === "resume" && byStatus === RESUMED);
  const noted = press && press.id !== t.noteId && !toldAsStatus ? view.top.note : null;

  const ended = s.status === "ended";
  const quiet = !ended && l.conn === "open" && !isResuming(l, at) && at - l.stateAt > LIVE_FOR_MS;
  const notLive = !ended && (quiet || (t.notLive && !live));
  const liveness = quiet && !t.notLive ? NOT_LIVE : t.notLive && live && !ended ? LIVE_AGAIN : null;

  const words = (ended ? change : null) ?? flashed ?? (warned && shown ? joined(shown) : null) ?? noted ?? change ?? liveness;
  const told: Told = {
    ...t,
    status: s.status,
    byStatus,
    noteId: press ? press.id : t.noteId,
    flash: flash ?? t.flash,
    warning,
    connecting: false,
    lost: live ? null : t.lost,
    notLive,
  };
  return { told, words };
}

/** What to say for the screen now, after what was told before. */
export function tell(t: Told, screen: Screen): Spoken {
  if (screen.page === "entry") {
    const { error } = screen;
    return { told: { ...NOTHING_TOLD, error }, words: error && error !== t.error ? error.text : null };
  }
  const { live: l, view, at } = screen;
  switch (view.kind) {
    case "connecting":
      return { told: { ...t, connecting: true }, words: t.connecting || t.lost ? null : CONNECTING };
    case "lost": {
      // Nothing more is said while this is told.
      const lost = view.phone ? "phone" : "host";
      return { told: { ...t, connecting: false, lost }, words: t.lost === lost ? null : joined(lostWords(view.phone)) };
    }
    case "run":
      return l.state ? runWords(t, l, l.state, view, at) : { told: t, words: null };
    case "dropped":
    case "ended":
      return { told: t, words: null };
  }
}
