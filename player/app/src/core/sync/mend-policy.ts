// What a sync does about damaged saved classes once its last page is applied (docs/design/class-list.md,
// "A damaged saved class"). Pure. The damaged file is the mark, so it goes last: a new copy takes its
// place, or, when the server's answer is not a class to keep, the skip marker is on disk first.
//
// A damaged class whose asking fails waits on its own, 30 seconds doubling to 30 minutes, and the
// changes are asked for at their own pace; so does a class the server never answers for (`again`). A wait
// is kept only for a class that is asked for by its id, so one
// that fails for ever is one entry, and they go with everything else of the account.
import { backoffMs, MAX_RETRY_AFTER_MS, retryWaitMs } from "./backoff-policy.ts";
import type { MendWait, Run, SyncState } from "./sync-state.ts";

export type Mend =
  /** Ask the server for this class. */
  | { readonly do: "ask"; readonly id: string }
  /** The skip markers changed since they were last on disk: write them. */
  | { readonly do: "commit" }
  /** These are skip markers on disk now: their damaged files go. */
  | { readonly do: "shed"; readonly ids: readonly string[] };

export const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));

type Waits = SyncState["mends"];

/** The classes asked for by their id: the damaged ones, and those the server has not answered for. */
export const asking = (s: Pick<SyncState, "damaged"> & Partial<Pick<SyncState, "again">>): readonly string[] => [...s.damaged, ...(s.again?.keys() ?? [])];

/** Whether the class still waits. A wait longer than any that is set is a clock that was put back: it is over. */
export const mendWaits = (mends: Waits, id: string, now: number): boolean => {
  const at = mends.get(id)?.at ?? 0;
  return now < at && at - now <= MAX_RETRY_AFTER_MS;
};
/** The waits once this class's asking failed; `afterMs`: the answer's Retry-After, which only lengthens the wait. */
export function mendFailed(mends: Waits, id: string, afterMs: number | null, now: number): Waits {
  const failures = (mends.get(id)?.failures ?? 0) + 1;
  const wait: MendWait = { failures, at: now + Math.max(backoffMs(failures), afterMs === null ? 0 : retryWaitMs(failures, afterMs)) };
  return new Map(mends).set(id, wait);
}
/** Only the waits of these classes. */
export const mendsOf = (mends: Waits, ids: ReadonlySet<string>): Waits => ([...mends.keys()].every((id) => ids.has(id)) ? mends : new Map([...mends].filter(([id]) => ids.has(id))));
/** Every class, or this one, may be asked for now; how often each failed is kept. */
export const mendsNow = (mends: Waits, only?: string): Waits => new Map([...mends].map(([id, w]) => [id, only === undefined || id === only ? { ...w, at: 0 } : w]));
/** When to wake after a sync that went well: the next page of changes, or a waiting class before it. */
export const mendWakeAt = (s: Pick<SyncState, "mends" | "listAt">, now: number): number => Math.max(now, Math.min(s.listAt, ...[...s.mends.values()].map((w) => w.at)));

/**
 * The next thing to do, or null when nothing is left for this sync. Each class is asked for
 * once, and not while it `waits`.
 */
export function mendNext(s: Pick<SyncState, "damaged" | "notUpdated"> & Partial<Pick<SyncState, "again">>, run: Pick<Run, "asked" | "markers"> & Partial<Pick<Run, "again">>, waits: (id: string) => boolean = () => false): Mend | null {
  const id = asking(s).find((x) => !run.asked.has(x) && !waits(x));
  if (id !== undefined) return { do: "ask", id };
  if (!sameIds(s.notUpdated, run.markers) || !sameIds(new Set(s.again?.keys()), new Set(run.again?.keys()))) return { do: "commit" };
  // Asked for, and still damaged: only a class that the answer made a skip marker lets go of its file.
  const ids = [...s.damaged].filter((x) => run.markers.has(x)).sort();
  return ids.length > 0 ? { do: "shed", ids } : null;
}
