// What class sync (main/sync/service.ts) is given and what it gives the shell. Types only.
import type { ClassRow } from "../../core/sync/class-list.ts";
import type { NamedMixes } from "../../core/sync/named-policy.ts";
import type { SyncView } from "../../core/sync/view.ts";
import type { BackendCall } from "../pairing/http.ts";
import type { ClassCache } from "./cache.ts";

/** The pairing as sync needs it. `account` is an opaque key for whose account the token reads, or null while that is not known. */
export interface SyncCredential {
  readonly origin: string;
  readonly token: string;
  readonly account: string | null;
  readonly expired: boolean;
}

export interface SyncDeps {
  readonly now: () => number;
  readonly call: BackendCall;
  readonly cache: ClassCache;
  readonly credential: () => SyncCredential | null;
  /** Asks the server whose account the token reads; the pairing then has sync run (main/sync/link.ts). */
  readonly identify: () => void;
  /** What the server said about the token, for the pairing to act on. */
  readonly report: (kind: "gone" | "expired") => void;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /**
   * Wipes what is kept with the cache (the music files index, ADR 0017 section 2). Called each time
   * the cache is wiped, whatever the cause, before the cache itself, and at once when that wipe waits
   * for the class being played, which does not need it. When it throws, the wipe is not done either.
   */
  readonly onWipe?: () => void;
}

export interface SyncService {
  /** Reads the cache at startup (again later, after a fault reading it), and syncs. */
  start(): void;
  /** Syncs now, unless a sync is running (a new pairing, or the user asked). */
  syncNow(): void;
  /** The pairing ended (its token is already deleted): the cache is wiped, after any class being played. */
  forgotten(): void;
  /** What the window may know, for the account paired now: nothing of another account's (core/sync/view.ts). */
  view(): SyncView;
  /** A class is being played, whoever is paired: for the shell's own decisions (the room window, the update gate), never for a window. */
  playing(): boolean;
  /**
   * The class list's rows: one per cached class that reads back with its hash, in title order. What
   * does not read back changes `view()`, so ask for the rows first.
   */
  list(): readonly ClassRow[];
  /** The Swedebeat mix ids the class list's classes name (core/mix/keep-policy.ts); nothing else of a document leaves. */
  mixes(): readonly string[];
  /** The same for the mix cache to spare, or null while a class the list lacks may name one more (core/sync/named-policy.ts). */
  spared(): readonly string[] | null;
  /**
   * The same with their account, only when the list is complete: the last sync finished, no sync
   * runs, no wipe waits, the pairing is the cached account's, every held class reads back and none is
   * damaged. Else null (core/sync/named-policy.ts). No class at all names no mix (an empty list); classes that
   * name no mix give null: the cache then deletes nothing for not being named.
   */
  named(): NamedMixes | null;
  /**
   * Runs `fn` as one look at the list: `list`, `mixes`, `spared`, `named` and `document` in it, and in
   * what it sets off, read and hash each saved class at most once together. Without it each call is a look.
   */
  oneLook<T>(fn: () => T): T;
  /**
   * Takes the snapshot of a cached class for play, or null when it is not held or does not read
   * back with its hash. Sync never changes it; a newer version applies after `unpin`.
   */
  pin(id: string, hash?: string): Readonly<Record<string, unknown>> | null;
  unpin(): void;
  /** A listed class's document, read only, without pinning it: null when the class list would not show it. */
  document(id: string): Readonly<Record<string, unknown>> | null;
  /** Calls the listener after a change to what the class list shows (a class, the pin, the status or the wipe). */
  watch(listener: () => void): void;
  stop(): void;
}
