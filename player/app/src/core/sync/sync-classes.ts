// How the state of class sync changes with what is known about single classes: a write that is on disk,
// a class the server did not answer for, and what a read of the list found. Pure: parts of the state
// machine in core/sync/sync-model.ts.
import { mendsOf, sameIds } from "./mend-policy.ts";
import type { Applied, Faults, Run, SyncState } from "./sync-state.ts";
import type { Step } from "./sync-events.ts";

const without = <T>(m: ReadonlyMap<string, T>, gone: (id: string) => boolean): ReadonlyMap<string, T> => ([...m.keys()].some(gone) ? new Map([...m].filter(([id]) => !gone(id))) : m);

/**
 * The server answered for the changes but not for this class: it is a skip marker, so any older copy
 * stays and is tagged, and it is asked for by its id, so the cursor can pass it. Both are written with
 * the cursor. A damaged class needs neither: its file is its mark.
 */
export const unanswered = (s: SyncState, id: string, publishedAt: string | null): SyncState => (s.damaged.has(id) ? s : { ...s, notUpdated: new Set(s.notUpdated).add(id), again: new Map(s.again).set(id, publishedAt) });
/** The answer is no class to keep: a skip marker, no longer asked for. */
export const skipped = (s: SyncState, id: string): SyncState => ({ ...s, notUpdated: new Set(s.notUpdated).add(id), again: without(s.again, (x) => x === id), mends: without(s.mends, (x) => x === id) });
/** The class is held as the server lists it: nothing is left to ask for. */
export const current = (s: SyncState, id: string): SyncState => (s.notUpdated.has(id) ? { ...s, notUpdated: new Set([...s.notUpdated].filter((x) => x !== id)), again: without(s.again, (x) => x === id), mends: without(s.mends, (x) => x === id) } : s);
/** Only the waits of classes that are still asked for by their id. */
export const pruned = (s: SyncState): SyncState => ({ ...s, mends: mendsOf(s.mends, new Set([...s.damaged, ...s.again.keys()])) });

/** The classes to list on disk as held, with their hashes; null for a damaged one. */
export const heldNow = (s: Pick<SyncState, "held" | "damaged">): ReadonlyMap<string, string | null> => new Map<string, string | null>([...s.held, ...[...s.damaged].map((id) => [id, null] as const)]);

/** A write is on disk: the state says so, and the run waits for nothing. */
export function applied(s: SyncState, run: Run, then: Applied): [SyncState, Run] {
  const free: Run = { ...run, wait: { for: "list" } };
  if ("cursor" in then) {
    const committed: Run = { ...free, committed: true, markers: then.skipped, again: then.again };
    return [{ ...s, account: run.account, cursor: then.cursor, notUpdated: then.skipped, again: then.again, run: committed }, committed];
  }
  if ("date" in then) return [{ ...s, published: new Map(s.published).set(...then.date), run: free }, free];
  const damaged = new Set(s.damaged);
  // The marker that took the class's place stays.
  if ("shed" in then) {
    for (const id of then.shed) damaged.delete(id);
    return [{ ...s, damaged, run: free }, free];
  }
  const held = new Map(s.held);
  const published = new Map(s.published);
  const notUpdated = new Set(s.notUpdated);
  if ("set" in then) {
    const [id, hash, at] = then.set;
    held.set(id, hash);
    if (at === null) published.delete(id);
    else published.set(id, at);
    notUpdated.delete(id);
    damaged.delete(id);
  } else {
    for (const id of then.drop) {
      held.delete(id);
      published.delete(id);
      notUpdated.delete(id);
      damaged.delete(id);
    }
  }
  const done = new Set("set" in then ? [then.set[0]] : then.drop);
  const settled = (id: string): boolean => done.has(id);
  const hidden = new Set([...s.hidden].filter((id) => !settled(id)));
  return [{ ...s, held, published, notUpdated, damaged, hidden, again: without(s.again, settled), mends: without(s.mends, settled), run: free }, free];
}

const sameFaults = (a: Faults | null, b: Faults | null): boolean => a === b || (a !== null && b !== null && a.folder === b.folder && a.none === b.none && a.lasting === b.lasting && sameIds(a.ids, b.ids));

/** The list was read. A damaged class is held no more; its file, or a mark in its place, and any skip marker it had, stay. `hidden`: read back as held, but the list has no row for it. */
export function readBack(s: SyncState, found: readonly string[], faults: Faults | null, bare: readonly string[], hidden: ReadonlySet<string>): Step {
  if (!sameIds(s.hidden, hidden)) s = { ...s, hidden };
  const next = sameFaults(s.faults, faults) ? s : { ...s, faults };
  const ids = found.filter((id) => s.held.has(id));
  if (ids.length === 0) return { state: next, effects: [] };
  const lost = (id: string): boolean => ids.includes(id);
  const state: SyncState = { ...next, held: without(s.held, lost), published: without(s.published, lost), damaged: new Set([...s.damaged, ...ids]) };
  const stand = bare.filter((id) => ids.includes(id));
  return { state, effects: s.account === null || stand.length === 0 ? [] : [{ do: "stand", account: s.account, ids: stand }] };
}
