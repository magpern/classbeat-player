// The effects class sync asks the edge for and the events the edge sends back (core/sync/sync-model.ts).
// Types only: no I/O, no logic.
import type { FetchResult, ListResult } from "./answers.ts";
import type { Credential, Faults, SyncState } from "./sync-model.ts";

export type Effect =
  | { readonly do: "list"; readonly run: number; readonly after: number }
  | { readonly do: "fetch"; readonly run: number; readonly id: string }
  | { readonly do: "keep"; readonly run: number; readonly account: string; readonly id: string; readonly hash: string; readonly publishedAt: string | null; readonly document: Readonly<Record<string, unknown>> }
  /** The held class, unchanged, was published at another time than its copy says: the copy gets this one. */
  | { readonly do: "date"; readonly run: number; readonly account: string; readonly id: string; readonly hash: string; readonly publishedAt: string }
  | { readonly do: "remove"; readonly run: number; readonly ids: readonly string[] }
  /** The cursor and the skip markers (class ids; `again`: those to ask for again) are one write, with the list of the classes held then (`heldNow`): none is on disk without the others. */
  | { readonly do: "commit"; readonly run: number; readonly account: string; readonly cursor: number; readonly skipped: readonly string[]; readonly again?: ReadonlyMap<string, string | null> }
  /** Read the cache; the result goes back in as `loaded` or `unreadable`. */
  | { readonly do: "load" }
  /** Delete every cached class and the cursor; the result goes back in as `wiped`. */
  | { readonly do: "wipe" }
  /** A wipe waits for the class being played: record it on disk now, so that a start before it wipes first. */
  | { readonly do: "mark" }
  /** Ask the pairing to learn whose account the token reads; it tells sync when it has. */
  | { readonly do: "identify" }
  /** These damaged classes have no damaged file to be known by after a restart: write a mark in each one's place. */
  | { readonly do: "stand"; readonly account: string; readonly ids: readonly string[] }
  /** Tell the pairing what the server said about its token. */
  | { readonly do: "report"; readonly kind: "gone" | "expired" }
  /** Send `due` at `at` (the edge's one timer; a new wake replaces the last). */
  | { readonly do: "wake"; readonly at: number };

export type SyncEvent =
  /** The cache on disk at start; `wipePending` when an earlier wipe did not finish. */
  | { readonly type: "loaded"; readonly account: string | null; readonly cursor: number; readonly held: ReadonlyMap<string, string>; readonly published: ReadonlyMap<string, string>; readonly skipped: ReadonlySet<string>; readonly again?: ReadonlyMap<string, string | null>; readonly damaged: ReadonlySet<string>; readonly wipePending: boolean }
  /** The cache could not be read: a disk fault, not a cache shown to be another account's. */
  | { readonly type: "unreadable"; readonly lasting: boolean }
  /**
   * The list was read: the held classes whose file is damaged, and what could not be read. `bare`:
   * those of the damaged whose file is gone, or is a whole class file but not the one held. `hidden`:
   * held and read back, with no row in the list.
   */
  | { readonly type: "read"; readonly damaged: readonly string[]; readonly faults: Faults | null; readonly bare?: readonly string[]; readonly hidden?: readonly string[] }
  /** `timed`: the timer of the last wake, not a start, a new pairing or the user. */
  | { readonly type: "due"; readonly credential: Credential | null; readonly timed?: boolean }
  | { readonly type: "listed"; readonly run: number; readonly answer: ListResult }
  /** `own`: the answer is about this class alone (core/sync/answers.ts, `aboutTheClass`). */
  | { readonly type: "fetched"; readonly run: number; readonly id: string; readonly answer: FetchResult; readonly own?: boolean }
  /** The result of a keep, date, remove or commit: true when it is on disk. */
  | { readonly type: "written"; readonly run: number; readonly ok: boolean }
  /** The result of a wipe: true when nothing of the cache is left. */
  | { readonly type: "wiped"; readonly ok: boolean }
  /** The pairing ended: unpaired here, or the token deleted. */
  | { readonly type: "forgotten" }
  | { readonly type: "pin"; readonly id: string; readonly hash: string }
  | { readonly type: "unpin" };

export interface Step {
  readonly state: SyncState;
  readonly effects: readonly Effect[];
}
