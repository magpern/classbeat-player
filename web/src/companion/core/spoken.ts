// What a screen reader is told, and when (docs/design/companion.md, "What a screen reader is told";
// issue #1291). Pure: no DOM, no I/O, no clock of its own. What was told before and the screen now
// go in; the words come out, or "" to empty the region, or null to leave it. The class view's rule
// is in spoken-class.ts, the least time and what waits in spoken-queue.ts.
import type { FieldError } from "./entry.ts";
import type { Live } from "./session.ts";
import type { LiveView } from "./view.ts";
import { classNext, classSeen, refusalSeen } from "./spoken-class.ts";
import { firstOf, leastMs } from "./spoken-queue.ts";
import type { Still, Waiting } from "./spoken-queue.ts";
import { CONNECTING, joined, lostWords } from "./words.ts";

export * from "./spoken-class.ts";
export * from "./spoken-queue.ts";

/** Words leave the region when they have been there this long. */
export const EMPTY_AFTER_MS = 10_000;

export type Screen =
  | { readonly page: "entry"; readonly error: FieldError | null; readonly at: number }
  | { readonly page: "live"; readonly live: Live; readonly view: LiveView; readonly at: number };

export type LiveScreen = Extract<Screen, { page: "live" }>;

/** What is in the region: what, since when, and whether it is still so. */
export interface There {
  readonly words: string;
  readonly at: number;
  readonly still: Still;
}

export interface Told {
  readonly there: There | null;
  readonly queue: readonly Waiting[];
  readonly error: FieldError | null;
  readonly run: string | null;
  /** The class's status as last seen; null before the first state. */
  readonly status: string | null;
  /** The status last written in the region. */
  readonly heard: string | null;
  /** The press whose note was told. */
  readonly noteId: string | null;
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

export const NOTHING_TOLD: Told = { there: null, queue: [], error: null, run: null, status: null, heard: null, noteId: null, flash: null, warning: null, connecting: false, lost: null, notLive: false };

/** Words to write now: whether they stay so, and what is told once they are written. */
export interface Next {
  readonly words: string;
  readonly still: Still;
  readonly told: Told;
}

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

/** What has happened, noted whether or not the region is free. */
function seen(t: Told, screen: Screen): Told {
  if (screen.page === "entry") return { ...NOTHING_TOLD, there: t.there, error: screen.error === t.error ? t.error : null };
  const { view, live } = screen;
  const told = refusalSeen(t, live);
  if (view.kind === "run" && live.state) return classSeen({ ...told, connecting: false }, live.state);
  return view.kind === "lost" ? { ...told, connecting: false } : told;
}

/** What waits and is always said, whatever the page: the end, then the refusals. */
function owed(t: Told): Next | null {
  const item = firstOf(t.queue, "end") ?? firstOf(t.queue, "refusal");
  return item ? { words: item.words, still: item.still, told: { ...t, queue: t.queue.filter((w) => w !== item), heard: item.kind === "end" ? "ended" : t.heard } } : null;
}

function next(t: Told, screen: Screen): Next | null {
  if (screen.page === "entry") {
    const { error } = screen;
    const still = (s: Screen): boolean => s.page === "entry" && s.error === error;
    return error && error !== t.error ? { words: error.text, still, told: { ...t, error } } : null;
  }
  const first = owed(t);
  if (first) return first;
  const { view, live } = screen;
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
  const { there } = t;
  const age = there ? screen.at - there.at : 0;
  // Nothing replaces or empties words that have not had their time.
  if (there && age < leastMs(there.words)) return { told: t, words: null };
  const say = next(t, screen);
  if (say) return { told: { ...say.told, there: { words: say.words, at: screen.at, still: say.still } }, words: say.words };
  if (there && (age >= EMPTY_AFTER_MS || !there.still(screen))) return { told: { ...t, there: null }, words: "" };
  return { told: t, words: null };
}
