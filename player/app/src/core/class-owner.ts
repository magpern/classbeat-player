// Whose class is open. A class started from the class list belongs to the account it was synced for;
// a class opened from a file belongs to none (null). An account is its opaque key (main/sync/link.ts),
// null while the computer is not paired or the account is not known. Pure. The owner stays in the
// shell: no snapshot, frame or message carries it.
import type { Loaded, PlayerState } from "./player-reducers.ts";

export interface OpenClass {
  readonly owner: string | null;
}

/** Whether the paired account may use what it has for this class: its own class, or one from a file. */
export const mayUse = (c: OpenClass, account: string | null): boolean => c.owner === null || c.owner === account;

/** Nothing brings such a class back from its end: it stays on "Class Complete" until it is left. */
export const isOver = (l: Loaded): boolean => l.sealed && l.clock.status === "ended";

/**
 * The account paired now, with the clock brought up to the moment. Another account's class that has not
 * started closes; one that has started goes on to its end, once. An account not known changes nothing:
 * it may be the same one.
 */
export function accountPaired(s: PlayerState, account: string | null): PlayerState {
  const l = s.loaded;
  if (l === null || account === null) return s;
  if (mayUse(l, account)) return l.sealed ? { ...s, loaded: { ...l, sealed: false } } : s;
  if (l.clock.status === "ready") return { loaded: null, error: null, loadId: s.loadId + 1 };
  return { ...s, loaded: { ...l, sealed: true } };
}
