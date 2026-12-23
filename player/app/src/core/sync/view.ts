// What the window may know about class sync. Pure. No token, no document, no account key. While
// the status is "unavailable" the cache could not be read, or, after it was, none of its class files
// can be: the files are kept, none is shown.
import { INITIAL, NONE } from "./sync-state.ts";
import type { Status, SyncState } from "./sync-state.ts";

export interface SyncView {
  readonly status: Status;
  /**
   * While the status is "unavailable": "lasting" when reading again will not help (a file where
   * the class folder should be, or a folder where a class file should be: the screen says what to
   * do), "passing" otherwise. Null at any other status.
   */
  readonly unavailable: "passing" | "lasting" | null;
  /** A wipe of the cache is under way, or waits for the class being played to end. */
  readonly wiping: boolean;
  /** The status is "waiting" because a write to the disk failed: no id, no path, no error text. */
  readonly unsaved: boolean;
  /** How many classes are cached, could be read and have a row. */
  readonly classes: number;
  /** The classes whose newer version could not be fetched (and is skipped): the older copy stays. */
  readonly notUpdated: readonly string[];
  /**
   * A class has no row: the server's answer for it was rejected as unusable and no verified copy of
   * it is held, its saved file is damaged, or its file could not be read at the last read of the
   * list, or it reads back and the list cannot show it. The class being played keeps its row (core/list/rows.ts), so it does not count. One boolean: no id, title or count of the failed class reaches the
   * window (docs/design/class-list.md, "A list that is incomplete").
   */
  readonly incomplete: boolean;
  /**
   * The class being played, and whether sync has something newer for after it: a newer version,
   * or its removal (the cached copy is gone; the snapshot plays to the end). A copy lost to damage
   * is no removal: "none".
   */
  readonly pinned: { readonly id: string; readonly after: "none" | "newer" | "removed" } | null;
}

/**
 * Nothing can be listed for a disk fault alone: the class folder cannot be read, or no class file
 * can. A damaged file was read, so beside one the list is only incomplete. Never while a class
 * plays: it keeps its row.
 */
const noneReadable = (s: SyncState): boolean => s.faults !== null && s.pinned === null && (s.faults.folder || (s.faults.none && s.damaged.size === 0));

export function syncView(s: SyncState): SyncView {
  const p = s.pinned;
  const now = p === null ? undefined : s.held.get(p.id);
  const lost = p !== null && (s.damaged.has(p.id) || s.notUpdated.has(p.id));
  const after = now === undefined ? (lost ? "none" : "removed") : now === p?.hash ? "none" : "newer";
  const unread = s.faults?.ids ?? NONE;
  const plate = s.status === "unavailable" || noneReadable(s);
  const noRow = (id: string): boolean => id !== p?.id && (!s.held.has(id) || unread.has(id) || s.hidden.has(id));
  return {
    status: plate ? "unavailable" : s.status,
    unavailable: !plate ? null : s.lasting || s.faults?.lasting === true ? "lasting" : "passing",
    wiping: s.wipePending,
    unsaved: s.unsaved && s.status === "waiting" && !plate,
    classes: plate ? 0 : [...s.held.keys()].filter((id) => !unread.has(id) && !s.hidden.has(id)).length,
    // Only classes still held: a class skipped that was never cached has no row to tag.
    notUpdated: [...s.notUpdated].filter((id) => s.held.has(id) && !unread.has(id) && !s.hidden.has(id)).sort(),
    incomplete: !plate && [...s.notUpdated, ...s.damaged, ...s.hidden, ...unread].some(noRow),
    pinned: p === null ? null : { id: p.id, after },
  };
}

/**
 * The view for the pairing now (null when there is none). While its account is not known, or the state
 * is still another account's, before sync has wiped it, the view is the one of a sync that has not
 * begun: no field of it comes from that state.
 */
export const viewFor = (s: SyncState, paired: { readonly account: string | null } | null): SyncView => {
  // With no pairing nothing is read, so a fault found earlier says nothing.
  if (paired === null) return syncView({ ...s, faults: null });
  return syncView(paired.account === null || (s.owner !== null && s.owner !== paired.account) ? INITIAL : s);
};
