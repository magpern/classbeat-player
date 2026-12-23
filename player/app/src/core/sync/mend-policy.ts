// What a sync does about damaged saved classes once its last page is applied (docs/design/class-list.md,
// "A damaged saved class"). Pure. The damaged file is the mark, so it goes last: a new copy takes its
// place, or, when the server's answer is not a class to keep, the skip marker is on disk first.
import type { Run, SyncState } from "./sync-state.ts";

export type Mend =
  /** Ask the server for this class. */
  | { readonly do: "ask"; readonly id: string }
  /** The skip markers changed since they were last on disk: write them. */
  | { readonly do: "commit" }
  /** These are skip markers on disk now: their damaged files go. */
  | { readonly do: "shed"; readonly ids: readonly string[] };

export const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));

/** The next thing to do, or null when nothing is left for this sync. Each damaged class is asked for once. */
export function mendNext(s: Pick<SyncState, "damaged" | "notUpdated">, run: Pick<Run, "asked" | "markers">): Mend | null {
  const id = [...s.damaged].find((x) => !run.asked.has(x));
  if (id !== undefined) return { do: "ask", id };
  if (!sameIds(s.notUpdated, run.markers)) return { do: "commit" };
  // Asked for, and still damaged: only a class that the answer made a skip marker lets go of its file.
  const ids = [...s.damaged].filter((x) => run.markers.has(x)).sort();
  return ids.length > 0 ? { do: "shed", ids } : null;
}
