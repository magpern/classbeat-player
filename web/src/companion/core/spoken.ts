// What a screen reader is told, and when (docs/design/companion.md, "What a screen reader is told";
// issue #1291). Pure: no DOM, no I/O, no clock of its own. What was told before and the screen now
// go in; the words come out, or "" to empty the region, or null to leave it. The class view's rule
// is in spoken-class.ts.
import type { FieldError } from "./entry.ts";
import type { Live } from "./session.ts";
import type { LiveView } from "./view.ts";
import { classWords, refusalWords } from "./spoken-class.ts";
import { CONNECTING, joined, lostWords } from "./words.ts";

export * from "./spoken-class.ts";

/** Words leave the region when they have been there this long. */
export const EMPTY_AFTER_MS = 10_000;

export type Screen =
  | { readonly page: "entry"; readonly error: FieldError | null; readonly at: number }
  | { readonly page: "live"; readonly live: Live; readonly view: LiveView; readonly at: number };

export type LiveScreen = Extract<Screen, { page: "live" }>;

/** What is in the region: since when, and whether it is still so. */
export interface There {
  readonly at: number;
  readonly still: (s: Screen) => boolean;
}

export interface Told {
  readonly there: There | null;
  readonly error: FieldError | null;
  readonly run: string | null;
  /** The class's status as last told or passed without words; null before the first state. */
  readonly status: string | null;
  /** The press whose note was told. */
  readonly noteId: string | null;
  /** The refusal or missing answer told. */
  readonly flash: object | null;
  /** The computer's warning told, until it goes away. */
  readonly warning: string | null;
  readonly connecting: boolean;
  /** The plate told, until the class is live again. */
  readonly lost: "phone" | "host" | null;
  /** "Not live" was told and "Live again" not yet. */
  readonly notLive: boolean;
}

export const NOTHING_TOLD: Told = { there: null, error: null, run: null, status: null, noteId: null, flash: null, warning: null, connecting: false, lost: null, notLive: false };

/** New words and whether they are still so, or nothing new. */
export interface Step {
  readonly told: Told;
  readonly say: { readonly words: string; readonly still: There["still"] } | null;
}

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

function lostStep(t: Told, phone: boolean): Step {
  const lost = phone ? "phone" : "host";
  if (t.lost === lost) return { told: { ...t, connecting: false }, say: null };
  const still = (s: Screen): boolean => s.page === "live" && s.view.kind === "lost" && s.view.phone === phone;
  return { told: { ...t, connecting: false, lost }, say: { words: joined(lostWords(phone)), still } };
}

function next(t: Told, screen: Screen): Step {
  if (screen.page === "entry") {
    const { error } = screen;
    const still = (s: Screen): boolean => s.page === "entry" && s.error === error;
    return { told: { ...NOTHING_TOLD, there: t.there, error }, say: error && error !== t.error ? { words: error.text, still } : null };
  }
  const { view } = screen;
  switch (view.kind) {
    case "connecting": {
      const still = (s: Screen): boolean => s.page === "live" && s.view.kind === "connecting";
      return { told: { ...t, connecting: true }, say: t.connecting || t.lost ? null : { words: CONNECTING, still } };
    }
    case "lost":
      // A refusal is always said, the plate after it.
      return refusalWords(t, screen.live) ?? lostStep(t, view.phone);
    case "run":
      return screen.live.state ? classWords({ ...t, connecting: false }, screen, screen.live.state, view) : { told: t, say: null };
    case "dropped":
    case "ended":
      return { told: t, say: null };
  }
}

/** What to do with the region for the screen now, after what was told before. */
export function tell(t: Told, screen: Screen): Spoken {
  const { told, say } = next(t, screen);
  if (say) return { told: { ...told, there: { at: screen.at, still: say.still } }, words: say.words };
  const there = told.there;
  if (there && (screen.at - there.at >= EMPTY_AFTER_MS || !there.still(screen))) return { told: { ...told, there: null }, words: "" };
  return { told, words: null };
}
