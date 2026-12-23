// The state of class sync (core/sync/sync-model.ts), and what it is before anything is read. Types
// and one value: no logic, no I/O.
import type { Change } from "./answers.ts";

/** What the pairing says, without the token: whose account it is (an opaque key, or null while it is not known) and whether it ran out. */
export interface Credential {
  readonly account: string | null;
  readonly expired: boolean;
}

/**
 * What the last read of the list could not read (a disk fault), after the cache was loaded. Nothing
 * was learned about these classes: they stay held, and nothing is deleted or asked for.
 */
export interface Faults {
  /** The held classes whose file could not be read; every held class when the folder could not be. */
  readonly ids: ReadonlySet<string>;
  /** The class folder itself could not be read. */
  readonly folder: boolean;
  /** No held class was read. */
  readonly none: boolean;
  /** Every fault is one that reading again does not cure (core/sync/fault-policy.ts). */
  readonly lasting: boolean;
}

/** The wait before a class whose asking failed is asked for again: its failures in a row, and when it is due. */
export interface MendWait {
  readonly failures: number;
  readonly at: number;
}

/** `unavailable`: the cache could not be read; it is kept, and read again later. */
export type Status = "unpaired" | "syncing" | "synced" | "offline" | "waiting" | "expired" | "unavailable";

export type Applied = { readonly set: readonly [id: string, hash: string, publishedAt: string | null] } | { readonly date: readonly [id: string, publishedAt: string] } | { readonly drop: readonly string[] } | { readonly shed: readonly string[] } | { readonly cursor: number; readonly skipped: ReadonlySet<string>; readonly again: ReadonlyMap<string, string | null> };
export type Wait = { readonly for: "list" } | { readonly for: "fetch"; readonly id: string; readonly publishedAt: string | null } | { readonly for: "write"; readonly then: Applied };

export interface Run {
  readonly id: number;
  readonly account: string;
  /** A full resync: the cursor is committed only at its end. */
  readonly full: boolean;
  /** Asks only for damaged classes that are due, between two syncs: no page of changes is asked for. */
  readonly mending: boolean;
  /** The cursor the current page was asked after. */
  readonly after: number;
  readonly page: { readonly cursor: number; readonly more: boolean } | null;
  /** The rest of the current page, applied in order. */
  readonly todo: readonly Change[];
  /** Whether the current page's cursor is on disk. */
  readonly committed: boolean;
  /** In a full resync, every class the server says the account holds. */
  readonly seen: ReadonlySet<string>;
  /** The damaged classes asked for in this run, and those a page's answer was not a class to keep for. */
  readonly asked: ReadonlySet<string>;
  /** The skip markers as this run last wrote them. */
  readonly markers: ReadonlySet<string>;
  /** Which of them are asked for again, as this run last wrote it. */
  readonly again: ReadonlyMap<string, string | null>;
  readonly wait: Wait;
}

export interface SyncState {
  /** Whose classes the cache on disk holds, or null: set by the cursor on disk. */
  readonly account: string | null;
  /**
   * Whose everything here is, also before a first cursor is on disk: the loaded cache's account, then
   * the last run's. Null only while nothing here is any account's. `account`, when set, is the same.
   */
  readonly owner: string | null;
  /** The cursor on disk. */
  readonly cursor: number;
  /** The cached classes: id to content hash. */
  readonly held: ReadonlyMap<string, string>;
  /** When each cached class was published, where known (an older cache file has no stamp). */
  readonly published: ReadonlyMap<string, string>;
  /**
   * The skip markers: ids whose newer version the server answered `unusable` for. The older copy, if
   * held, is kept and tagged; with none held the list is incomplete (docs/design/class-list.md). An id
   * only, never the document. Written with the cursor (`commit`), so it survives a restart.
   */
  readonly notUpdated: ReadonlySet<string>;
  /**
   * The skip markers whose class the server did not answer for (a 5xx, an answer that is not JSON): asked
   * for by their id until it does. With the time the page gave, for the copy that comes. Each is in
   * `notUpdated` too, and is written with it.
   */
  readonly again: ReadonlyMap<string, string | null>;
  /**
   * The damaged classes: their file is not the class that was kept, or is gone. Never in `held`; what
   * is on disk (the file, a mark in its place, or the list of the held classes) stays as the mark. In the order they are asked for: one that could not be, goes last.
   */
  readonly damaged: ReadonlySet<string>;
  /** Held classes whose file reads back as it was kept, and that the list still has no row for (class-list.ts). */
  readonly hidden: ReadonlySet<string>;
  /** The classes that wait on their own, by id, because their asking failed; none that a finished sync does not ask for by id. In memory only. */
  readonly mends: ReadonlyMap<string, MendWait>;
  /** When the next page of changes is due after a sync that went well; 0 when the last one did not. */
  readonly listAt: number;
  /** What the last read of the list could not read, or null. */
  readonly faults: Faults | null;
  /** The last run ended because a write to the cache failed. */
  readonly unsaved: boolean;
  /** The cache could not be read, and a retry will not change that (see fault-policy.ts). */
  readonly lasting: boolean;
  readonly run: Run | null;
  readonly runs: number;
  readonly failures: number;
  /** How often the account's id was asked for since the last sync began. */
  readonly asks: number;
  readonly status: Status;
  /** The class being played: its id and the hash of the snapshot taken when it started. */
  readonly pinned: { readonly id: string; readonly hash: string } | null;
  /** The pairing ended, or the account changed, while a class played: wipe when it ends. */
  readonly wipeAfterPin: boolean;
  /** A wipe was asked and has not yet been reported done: nothing syncs or plays until it is. */
  readonly wipePending: boolean;
  /** The cache is not read yet, or its read failed: nothing syncs or plays until it is. */
  readonly unread: boolean;
}

export const EMPTY: ReadonlyMap<string, string> = new Map();
export const NONE: ReadonlySet<string> = new Set();
export const NO_STAMPS: ReadonlyMap<string, string> = new Map();
export const NO_AGAIN: ReadonlyMap<string, string | null> = new Map();
export const NO_WAITS: ReadonlyMap<string, MendWait> = new Map();
export const INITIAL: SyncState = { account: null, owner: null, cursor: 0, held: EMPTY, published: NO_STAMPS, notUpdated: NONE, again: NO_AGAIN, damaged: NONE, hidden: NONE, mends: NO_WAITS, listAt: 0, faults: null, unsaved: false, lasting: false, run: null, runs: 0, failures: 0, asks: 0, status: "unpaired", pinned: null, wipeAfterPin: false, wipePending: false, unread: true };
