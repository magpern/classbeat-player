// What a screen reader is told, and when (docs/design/companion.md, "What a screen reader is told";
// issues #1291 and #1302). Pure: no DOM, no I/O, no clock of its own. What was told before and the
// screen now go in; the words come out, or "" to empty the region, or null to leave it. The class
// view's rule is in spoken-class.ts, this phone's presses in spoken-press.ts, the least time and
// the queue in src/announce/queue.ts.
import { firstOf, turn } from "../../announce/queue.ts";
import type { Say, There, Waiting } from "../../announce/queue.ts";
import type { FieldError } from "./entry.ts";
import type { Live, Pending } from "./session.ts";
import type { LiveView } from "./view.ts";
import { classNext, classSeen } from "./spoken-class.ts";
import { firstResult, pressSeen } from "./spoken-press.ts";
import { CONNECTING, DROPPED_TITLE, ENDED_TITLE, FULL_TITLE, joined, lostWords } from "./words.ts";

export * from "./spoken-class.ts";
export { EMPTY_AFTER_MS, leastMs } from "../../announce/queue.ts";

export type Screen =
  /** `full`: two phones already; `asking`: a request for control is under way. */
  | { readonly page: "entry"; readonly error: FieldError | null; readonly full: boolean; readonly asking: boolean; readonly at: number }
  | { readonly page: "live"; readonly live: Live; readonly view: LiveView; readonly at: number };

export type LiveScreen = Extract<Screen, { page: "live" }>;

/**
 * What waits for the region. "end" and "refusal" are said whatever comes (a later press that works
 * drops the refusals before it); "note" and "status" only while they are so.
 */
export type Queued = Waiting<Screen, "end" | "refusal" | "note" | "status">;

export interface Told {
  readonly there: There<Screen> | null;
  readonly queue: readonly Queued[];
  readonly error: FieldError | null;
  /** A request under way, or one answered "Two phones already" whose title is still to be said. */
  readonly full: "asking" | "owed" | null;
  /** The page without control, or of an ended session, was told. */
  readonly gone: boolean;
  readonly run: string | null;
  /** The class's status as last seen; null before the first state. */
  readonly status: string | null;
  /** The status last written in the region. */
  readonly heard: string | null;
  /** The press whose note was seen. */
  readonly noteId: string | null;
  /** A skip to the next interval, until a state after its answer names it. */
  readonly skipped: { readonly press: Pending; readonly seq: number; readonly run: string } | null;
  /** When the latest press that worked was made. */
  readonly workedAt: number;
  /** The refusal or missing answer seen. */
  readonly flash: object | null;
  /** The computer's warning told, until it goes away. */
  readonly warning: string | null;
  readonly connecting: boolean;
  /** The plate told, until the class is live again. */
  readonly lost: "phone" | "host" | null;
  /** "Not live" was told and "Live again" not yet. */
  readonly notLive: boolean;
}

export const NOTHING_TOLD: Told = { there: null, queue: [], error: null, full: null, gone: false, run: null, status: null, heard: null, noteId: null, skipped: null, workedAt: -1, flash: null, warning: null, connecting: false, lost: null, notLive: false };

/** Words to write now: whether they stay so, and what is told once they are written. */
export interface Next extends Say<Screen> {
  readonly told: Told;
}

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

/** What has happened, noted whether or not the region is free. */
function seen(t: Told, screen: Screen): Told {
  if (screen.page === "entry") {
    // Only a request's answer makes the title owed, never a change of the page by typing.
    const answer = screen.full && !screen.error ? "owed" : null;
    const full = screen.asking ? "asking" : t.full === "asking" ? answer : screen.full ? t.full : null;
    return { ...NOTHING_TOLD, there: t.there, error: screen.error === t.error ? t.error : null, full };
  }
  const { view, live } = screen;
  const told = pressSeen(t, screen);
  if (view.kind === "run" && live.state) return classSeen({ ...told, connecting: false }, live.state);
  return view.kind === "lost" ? { ...told, connecting: false } : told;
}

/** What waits and is said whatever the page: the end, then a refusal that no earlier press's note is before. */
function owed(t: Told, live: Live): Next | null {
  const result = firstResult(t, live);
  const item = firstOf(t.queue, "end") ?? (result?.kind === "refusal" ? result : undefined);
  return item ? { words: item.words, still: item.still, told: { ...t, queue: t.queue.filter((w) => w !== item), heard: item.kind === "end" ? "ended" : t.heard } } : null;
}

function next(t: Told, screen: Screen): Next | null {
  if (screen.page === "entry") {
    const { error } = screen;
    if (error && error !== t.error) return { words: error.text, still: (s) => s.page === "entry" && s.error === error, told: { ...t, error } };
    return t.full === "owed" ? { words: FULL_TITLE, still: (s) => s.page === "entry" && s.full, told: { ...t, full: null } } : null;
  }
  const { view, live } = screen;
  const first = owed(t, live);
  if (first) return first;
  if (view.kind === "dropped" || view.kind === "ended") {
    const { kind } = view;
    return t.gone ? null : { words: kind === "dropped" ? DROPPED_TITLE : ENDED_TITLE, still: (s) => s.page === "live" && s.view.kind === kind, told: { ...t, gone: true } };
  }
  if (view.kind === "connecting") {
    const still = (s: Screen): boolean => s.page === "live" && s.view.kind === "connecting";
    return t.connecting || t.lost ? null : { words: CONNECTING, still, told: { ...t, connecting: true } };
  }
  if (view.kind === "lost") {
    const { phone } = view;
    const lost = phone ? "phone" : "host";
    const still = (s: Screen): boolean => s.page === "live" && s.view.kind === "lost" && s.view.phone === phone;
    return t.lost === lost ? null : { words: joined(lostWords(phone)), still, told: { ...t, lost } };
  }
  return view.kind === "run" && live.state ? classNext(t, screen, live.state, view) : null;
}

/** What to do with the region for the screen now, after what was told before. */
export function tell(before: Told, screen: Screen): Spoken {
  const t = seen(before, screen);
  const r = turn(t.there, screen, screen.at, () => next(t, screen));
  return { told: { ...(r.said ? r.said.told : t), there: r.there }, words: r.words };
}
