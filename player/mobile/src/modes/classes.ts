// The class list's data from native code (issue #631): listClasses and syncNow answer
// {classes: [{id, title, minutes, songs, source}], status}. Read strictly: an answer of any other shape is
// "unexpected" and shows nothing new, never a guess. Pure: no DOM, no bridge. The words of each
// status follow docs/design/class-list.md, "States".
import { knownSource, type Source, unknownSource } from "../music-source.ts";
import { refused } from "../swedebeat-off.ts";

export type Status = "syncing" | "synced" | "offline" | "waiting" | "expired" | "unpaired" | "unavailable";

export interface ClassRow {
  readonly id: string;
  readonly title: string;
  readonly facts: string;
  readonly songs: number;
  /** Where the class's songs come from, when native code says. Only "swedebeat" changes anything (swedebeat-off.ts). */
  readonly source?: Source;
  /** A newer version of this class could not be loaded; the row is the older copy. Absent means false. */
  readonly notUpdated?: true;
  /** Of a class format or a music source this app does not know: `facts` says so in place of the length and the songs. Absent means false. */
  readonly needsNewer?: true;
}

export interface ClassList {
  readonly classes: readonly ClassRow[];
  readonly status: Status;
  /** A class could not be loaded and no verified copy is held. Carries no id, title or count. */
  readonly incomplete: boolean;
}

/** The words of the two cues (docs/design/class-list.md, "A list that is incomplete" and "The phone's class list"). */
export const INCOMPLETE_LINE = "List incomplete";
export const INCOMPLETE_SOME = "Not every class could be loaded.";
export const INCOMPLETE_WITH_CLASSES = `${INCOMPLETE_SOME} The classes shown still play.`;
export const INCOMPLETE_NO_CLASSES = "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly.";
export const NOT_UPDATED = "Could not be updated: older copy shown";
/** The row's second line for a class of a format or a music source this app does not know ("States", "Class needs a newer player"). */
export const NEEDS_NEWER = "This class needs a newer version of the player";

/**
 * Whether every listed class can be started: only then does a line say that they still play ("Classes that
 * still play"). `swedebeatOff`: this app refuses a class from there (swedebeat-off.ts).
 */
const everyPlays = (list: ClassList, swedebeatOff: boolean): boolean => list.classes.every((c) => c.needsNewer !== true && !refused(swedebeatOff, c.source));

/**
 * What the status row and the detail line under it say. "List incomplete" replaces the status words
 * only when the status is "synced"; with any other status the words stay and the detail line is the
 * cue. A sync takes no cue away ("A sync moves nothing"); unpaired and unavailable have none at all.
 */
export function statusView(list: ClassList, swedebeatOff = false): { readonly line: string; readonly away: boolean; readonly detail: string | null } {
  const words = STATUS_WORDS[list.status].line;
  const cue = list.incomplete && list.status !== "unpaired" && list.status !== "unavailable";
  if (!cue) return { line: words, away: false, detail: null };
  const detail = list.classes.length === 0 ? INCOMPLETE_NO_CLASSES : everyPlays(list, swedebeatOff) ? INCOMPLETE_WITH_CLASSES : INCOMPLETE_SOME;
  return list.status === "synced" ? { line: INCOMPLETE_LINE, away: true, detail } : { line: words, away: false, detail };
}

/**
 * The detail of the plate that ran out: the sentence about saved classes only where a class is listed and
 * every one can be started (docs/design/class-list.md, "A pairing that ran out"). With none and the list incomplete the cue
 * under the plate already says that none is shown.
 */
function expiredPlate(list: ClassList, swedebeatOff: boolean): string {
  if (list.classes.length > 0) return `Pair again to get new and changed classes.${everyPlays(list, swedebeatOff) ? " Saved classes still play." : ""}`;
  return list.incomplete ? "Pair again to get your classes." : "Pair again to get your classes. No classes are saved on this phone.";
}

/** What a plate under the status row says for this list, or null where the status has no plate. */
export function plateDetail(list: ClassList, swedebeatOff = false): string | null {
  const p = STATUS_WORDS[list.status].plate;
  return p === undefined ? null : typeof p === "string" ? p : p(list, swedebeatOff);
}

/** The status line, or a plate (head, detail) for the states class-list.md shows as one. */
export const STATUS_WORDS: Readonly<Record<Status, { readonly line: string; readonly plate?: string | ((list: ClassList, swedebeatOff: boolean) => string) }>> = {
  syncing: { line: "Syncing" },
  synced: { line: "Up to date" },
  offline: { line: "Offline" },
  waiting: { line: "Sync is waiting" },
  expired: { line: "The pairing has run out", plate: expiredPlate },
  unpaired: { line: "Not paired" },
  unavailable: { line: "The saved classes could not be read", plate: "Close the app and open it again." },
};

export const PAIR_AGAIN = "Pair again";
export const UNPAIR = "Unpair this phone";

const STATUSES = Object.keys(STATUS_WORDS) as Status[];
/** A class id as native code checks it (Calls.isClassId): a lower-case UUID. */
export const CLASS_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The list from listClasses or syncNow, or null when the answer is not exactly that shape. */
export function parseClassList(reply: unknown): ClassList | null {
  // `incomplete` is optional, as `source` and `notUpdated` are: iOS shares this parser and a missing key means false.
  const o = exactly(reply, ["classes", "status"]) ?? exactly(reply, ["classes", "status", "incomplete"]);
  if (o === null || !Array.isArray(o.classes)) return null;
  if ("incomplete" in o && o.incomplete !== true && o.incomplete !== false) return null;
  const status = STATUSES.find((s) => s === o.status);
  if (status === undefined) return null;
  const classes: ClassRow[] = [];
  for (const item of o.classes) {
    // The rest are optional. `source` is the class's own word for it, so one this app does not know is a class for a newer one.
    const c = withOptional(item, ["id", "title", "minutes", "songs"], ["source", "notUpdated", "needsNewer"]);
    if (c === null || typeof c.id !== "string" || !CLASS_ID.test(c.id) || typeof c.title !== "string" || c.title === "") return null;
    if (!count(c.minutes) || !count(c.songs)) return null;
    if ("source" in c && (typeof c.source !== "string" || c.source === "")) return null;
    const source = typeof c.source === "string" && knownSource(c.source) ? c.source : undefined;
    if ("notUpdated" in c && typeof c.notUpdated !== "boolean") return null;
    if ("needsNewer" in c && typeof c.needsNewer !== "boolean") return null;
    const needsNewer = c.needsNewer === true || unknownSource(c.source);
    classes.push({
      id: c.id,
      title: c.title,
      facts: needsNewer ? NEEDS_NEWER : facts(c.minutes, c.songs),
      songs: c.songs,
      ...(source === undefined ? {} : { source }),
      ...(c.notUpdated === true ? { notUpdated: true as const } : {}),
      ...(needsNewer ? { needsNewer: true as const } : {}),
    });
  }
  return { classes, status, incomplete: o.incomplete === true };
}

/** "45 min · 11 songs": the length and song count, as the row's second line. */
export function facts(minutes: number, songs: number): string {
  return `${minutes} min · ${songs} ${songs === 1 ? "song" : "songs"}`;
}

const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The object when its own keys are exactly [keys], else null. */
function exactly(v: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const own = Object.keys(v).sort();
  const want = [...keys].sort();
  return own.length === want.length && own.every((k, i) => k === want[i]) ? (v as Record<string, unknown>) : null;
}

/** The object when it has every key of [required] and any of [optional], and no other. */
function withOptional(v: unknown, required: readonly string[], optional: readonly string[]): Record<string, unknown> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const own = Object.keys(v);
  if (!required.every((k) => own.includes(k))) return null;
  return own.every((k) => required.includes(k) || optional.includes(k)) ? (v as Record<string, unknown>) : null;
}
