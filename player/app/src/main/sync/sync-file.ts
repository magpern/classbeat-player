// The class cache's sync.json (main/sync/cache.ts): what it holds, read from its JSON and written as
// text. Pure: no file is touched here, and nothing is logged.
//
//   {"v":1,"account":"<key>","cursor":<n>,"skipped":["<class id>",…],"again":{"<class id>":"<stamp>",…},"held":{"<class id>":"sha256:…",…}}
//
// - skipped is optional: the classes whose newer version was rejected as unusable, ids only.
// - again is optional: which of the skipped the server did not answer for, so that they are asked for
//   again, with the time each was published, or null.
// - held is optional: the classes the cache holds, each with its content hash, or null for one that is
//   damaged. A file from before it existed has none. A class that is not in it is only not known from it.
// An entry that is not one is dropped, and a field that is malformed is lost alone. An older version of
// the app ignores a field it does not know, and drops it when it writes the file.
import { isClassId, isStamp } from "../../core/sync/answers.ts";
import { HASH, isObject, KEY } from "./class-files.ts";

export interface SyncFile {
  readonly account: string;
  readonly cursor: number;
  readonly skipped: ReadonlySet<string>;
  /** Those of `skipped` to ask for again, with the time each was published. */
  readonly again: ReadonlyMap<string, string | null>;
  /** The held classes: id to content hash, or null for a damaged one. */
  readonly held: ReadonlyMap<string, string | null>;
}

/** At most MAX_SKIPPED ids of 36 characters, twice, and as many times fit well inside it. */
export const MAX_SYNC_FILE_BYTES = 2 * 1024 * 1024;
/** `held` never makes the file longer than this: earlier versions of the app refuse a longer one, and would clear the cache for it. */
export const MAX_WITH_HELD_BYTES = 1024 * 1024;
const MAX_STAMP = 40;
export const MAX_SKIPPED = 10_000;

/** The class ids of a stored list of markers, without repeats. */
const markers = (raw: unknown): Set<string> => new Set(Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === "string" && isClassId(x)))].sort().slice(0, MAX_SKIPPED) : []);

/** Which of the markers are asked for again; a time that is none is null. */
const againOf = (entries: Iterable<readonly [string, unknown]>, skipped: ReadonlySet<string>): Map<string, string | null> => new Map([...entries].filter(([id]) => skipped.has(id)).map(([id, at]) => [id, isStamp(at) && at.length <= MAX_STAMP ? at : null]));

const isHeld = (entry: [string, unknown]): entry is [string, string | null] => isClassId(entry[0]) && (entry[1] === null || (typeof entry[1] === "string" && HASH.test(entry[1])));

const entriesOf = (raw: unknown): [string, unknown][] => (isObject(raw) ? Object.entries(raw) : []);

/** The file's content, or null when it does not name an account and a cursor. */
export function parseSyncFile(raw: unknown): SyncFile | null {
  if (!isObject(raw) || raw.v !== 1 || typeof raw.account !== "string" || !KEY.test(raw.account) || !Number.isSafeInteger(raw.cursor) || (raw.cursor as number) < 0) return null;
  const skipped = markers(raw.skipped);
  return { account: raw.account, cursor: raw.cursor as number, skipped, again: againOf(entriesOf(raw.again), skipped), held: new Map(entriesOf(raw.held).filter(isHeld)) };
}

/** The entries of `held` that fit in `room` bytes: the damaged ones first, then by id, so that the same ones stay. */
function fitting(held: SyncFile["held"], room: number): Map<string, string | null> {
  const ordered = [...held].filter(isHeld).sort(([a, x], [b, y]) => Number(x !== null) - Number(y !== null) || (a < b ? -1 : 1));
  const kept = new Map<string, string | null>();
  for (const [id, hash] of ordered) {
    // Both quoted, with a colon and a comma; all of it is ASCII.
    room -= JSON.stringify(id).length + JSON.stringify(hash).length + 2;
    if (room < 0) break;
    kept.set(id, hash);
  }
  return kept;
}

/** What is written for `f`, and `f` as it then reads back. Throws when it names no account or no cursor. */
export function syncFileText(f: Omit<SyncFile, "skipped"> & { readonly skipped: Iterable<string> }): { readonly text: string; readonly file: SyncFile } {
  const { account, cursor } = f;
  if (!KEY.test(account) || !Number.isSafeInteger(cursor) || cursor < 0) throw new Error("not a cursor");
  const skipped = markers([...f.skipped]);
  const again = againOf(f.again, skipped);
  const base = { v: 1, account, cursor, ...(skipped.size > 0 ? { skipped: [...skipped] } : {}), ...(again.size > 0 ? { again: Object.fromEntries(again) } : {}) };
  const held = fitting(f.held, MAX_WITH_HELD_BYTES - JSON.stringify({ ...base, held: {} }).length);
  return { text: JSON.stringify({ ...base, ...(held.size > 0 ? { held: Object.fromEntries(held) } : {}) }), file: { account, cursor, skipped, again, held } };
}
