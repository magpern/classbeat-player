// Class sync (plan, section 5: "Player API", "Offline", "A class being played is pinned",
// "Deletion and retention"; ADR 0002, sections 6 and 7) as a pure state machine: an event and the
// time in, the next state and the effects for the edge to carry out. No I/O, no timers, no clock.
//
// - The cursor moves only once everything up to it is on disk: a page's removals and classes are
//   applied one at a time, in order, and only then is its cursor committed. A crash or a failure
//   repeats the page, which is harmless (a class already held with the same hash is not fetched).
// - `resync_required` starts a full resync from 0. Its cursor is committed only at its end, after
//   every held class the server no longer lists is removed.
// - A removal deletes the cached document at once.
// - A class being played is a snapshot the edge holds; sync never changes it. A newer version is
//   cached and shown as available; it applies after the class.
// - `token_revoked`, `token_unknown` and the pairing ending wipe the cache, after any class being
//   played has ended (ADR 0002, section 6). Only the cache waits for the class: the pairing
//   deletes its token at once. A wipe is done only when the edge says it is on disk: until then
//   nothing is synced, for any account, and nothing is pinned. A failed wipe is tried again with
//   a backoff and at every start (the edge keeps a marker on disk until it succeeds).
// - `token_expired` keeps the cache (the same table): the app stops asking until it is paired
//   again, and a new pairing to the same account continues.
// - Nothing syncs before the cache is read. A cache shown to be another account's, or to hold
//   classes with no cursor, is wiped. A cache that cannot be read (a disk fault) is kept as it
//   is: sync shows "unavailable" and the read is tried again with the fault backoff.
// - No answer, a 5xx or a 429 never deletes anything; the app asks again later. Only the server's
//   own word deletes a class: a removal, `not_found`, a full resync that no longer lists it, or
//   the pairing gone. A class answer that cannot be kept is skipped, its cached copy kept, and
//   the cursor moves past it: it is fetched again only once it is published again or on a resync.
// - A damaged class is asked for by its id at the end of each sync, until it is replaced, removed or
//   a skip marker (mend-policy.ts). One whose asking fails waits on its own: the changes are asked for
//   at their normal pace, and between two syncs only the class that is due is asked for.
import type { FetchResult, ListResult, Refusal } from "./answers.ts";
import { backoffMs, retryWaitMs, SYNC_EVERY_MS } from "./backoff-policy.ts";
import { mendFailed, mendNext, mendsNow, mendsOf, mendWaits, mendWakeAt, sameIds } from "./mend-policy.ts";
import { EMPTY, NO_STAMPS, NO_WAITS, NONE } from "./sync-state.ts";
import type { Applied, Credential, Faults, Run, SyncState, Wait } from "./sync-state.ts";
import type { Effect, Step, SyncEvent } from "./sync-events.ts";

export type { Effect, Step, SyncEvent } from "./sync-events.ts";
export type { Credential, Faults, Status, SyncState } from "./sync-state.ts";
export { INITIAL } from "./sync-state.ts";

const stay = (state: SyncState): Step => ({ state, effects: [] });
const later = (state: SyncState, at: number, effects: readonly Effect[] = []): Step => ({ state, effects: [...effects, { do: "wake", at }] });

/** The cache emptied: nothing held, no account, no cursor, no status of a sync. The pin and the counters stay. */
const emptied = (s: SyncState): SyncState => ({ ...s, account: null, owner: null, cursor: 0, held: EMPTY, published: NO_STAMPS, notUpdated: NONE, damaged: NONE, mends: NO_WAITS, listAt: 0, faults: null, unsaved: false, run: null, status: "unpaired", wipeAfterPin: false });

/** Forget the cache now and ask the edge to delete it; it counts as gone only once `wiped` says so. */
const wiping = (s: SyncState): Step => ({ state: { ...emptied(s), wipePending: true }, effects: [{ do: "wipe" }] });

/** The same while a class plays: it goes on, and the wipe follows its end, or comes first at the next start. */
const wipeLater = (s: SyncState): Step => ({ state: { ...s, wipeAfterPin: true }, effects: [{ do: "mark" }] });

function newRun(s: SyncState, account: string, full: boolean): Step {
  const run: Run = { id: s.runs + 1, account, full, mending: false, after: full ? 0 : s.cursor, page: null, todo: [], committed: false, seen: new Set(), asked: NONE, markers: s.notUpdated, wait: { for: "list" } };
  return { state: { ...s, owner: account, runs: run.id, run, asks: 0, listAt: 0, unsaved: false, status: "syncing" }, effects: [{ do: "list", run: run.id, after: run.after }] };
}

/** A run between two syncs: only the damaged classes that are due, as if an empty page had just been applied. */
function mendRun(s: SyncState, account: string, now: number): Step {
  const run: Run = { id: s.runs + 1, account, full: false, mending: true, after: s.cursor, page: { cursor: s.cursor, more: false }, todo: [], committed: true, seen: new Set(), asked: NONE, markers: s.notUpdated, wait: { for: "list" } };
  return advance({ ...s, runs: run.id, run, unsaved: false, status: "syncing" }, run, now);
}

function due(s: SyncState, c: Credential | null, timed: boolean, now: number): Step {
  if (s.wipeAfterPin) return stay(s);
  if (s.run !== null) {
    // Another account's run ends here: what is stored for that account does not wait for its answer.
    if (c === null || c.account === null || c.account === s.run.account) return stay(s);
    s = { ...s, run: null, status: "unpaired" };
  }
  // An unfinished wipe comes first, whoever is paired, or nobody.
  if (s.wipePending) return { state: s, effects: [{ do: "wipe" }] };
  // Then the cache is read: nothing is synced into a folder whose contents are not known.
  if (s.unread) return { state: s, effects: [{ do: "load" }] };
  if (c === null) return later({ ...s, status: "unpaired" }, now + SYNC_EVERY_MS);
  if (c.expired) return later({ ...s, status: "expired" }, now + SYNC_EVERY_MS);
  // Not known whose the token is: nothing here is served, kept or wiped; the pairing asks, as often as a sync would.
  if (c.account === null) return later({ ...s, asks: s.asks + 1, status: "unpaired" }, now + Math.min(backoffMs(s.asks + 1), SYNC_EVERY_MS), [{ do: "identify" }]);
  // What is here is another account's (or classes of none recorded): never shown to this one, nor
  // saved as its own. The owner is asked, not the cursor's account: a run that stopped before its
  // first cursor leaves skip markers and classes that no account is on disk for.
  if (s.owner !== c.account && (s.owner !== null || s.held.size > 0 || s.damaged.size > 0)) {
    if (s.pinned !== null) return wipeLater({ ...s, status: "unpaired" });
    // Synced from 0 once the wipe is reported done.
    return wiping(s);
  }
  // The timer, before the next page of changes is due: a damaged class is, or it came a moment early.
  if (timed && now < s.listAt && s.listAt - now <= SYNC_EVERY_MS) return [...s.damaged].some((id) => !mendWaits(s.mends, id, now)) ? mendRun(s, c.account, now) : later(s, mendWakeAt(s, now));
  // A start, a new pairing or the user asks for everything now.
  return newRun(timed ? s : { ...s, mends: mendsNow(s.mends) }, c.account, false);
}

/** The pairing is gone: wipe now, or once the class being played has ended. */
function forgotten(s: SyncState): Step {
  const ended: SyncState = { ...s, run: null, status: "unpaired" };
  if (s.pinned !== null) return wipeLater(ended);
  return wiping(ended);
}

function wiped(s: SyncState, ok: boolean, now: number): Step {
  if (!s.wipePending) return stay(s);
  // Wiped, the folder is known to be empty: there is nothing left to read.
  if (ok) return later({ ...s, wipePending: false, unread: false, failures: 0 }, now);
  const failures = s.failures + 1;
  return later({ ...s, failures }, now + backoffMs(failures));
}

function refused(s: SyncState, r: Refusal, now: number): Step {
  if (r.kind === "gone") {
    const next = forgotten(s);
    return { state: next.state, effects: [{ do: "report", kind: "gone" }, ...next.effects] };
  }
  if (r.kind === "expired") return later({ ...s, run: null, status: "expired" }, now + SYNC_EVERY_MS, [{ do: "report", kind: "expired" }]);
  const failures = s.failures + 1;
  const wait = r.kind === "retry" ? retryWaitMs(failures, r.afterMs) : backoffMs(failures);
  return later({ ...s, run: null, listAt: 0, failures, unsaved: false, status: r.kind === "offline" ? "offline" : "waiting" }, now + wait);
}

/** The class a refused answer or a failed write was for is asked for after the other damaged ones next time. */
const askedLast = (s: SyncState, id: string | null): SyncState => (id !== null && s.damaged.has(id) ? { ...s, damaged: new Set([...s.damaged].filter((x) => x !== id)).add(id) } : s);

const waiting = (s: SyncState, run: Run, wait: Wait, effect: Effect): Step => ({ state: { ...s, run: { ...run, wait } }, effects: [effect] });

/** The next thing to do in a run: apply the page's next change, commit, ask for the next page, or finish. */
function advance(s: SyncState, run: Run, now: number): Step {
  for (let i = 0; i < run.todo.length; i++) {
    const c = run.todo[i];
    const rest = { ...run, todo: run.todo.slice(i + 1) };
    if (c.removed) return waiting(s, rest, { for: "write", then: { drop: [c.id] } }, { do: "remove", run: run.id, ids: [c.id] });
    // Its damaged file is the mark, so the cursor can pass it: it is asked for by its id once it is due.
    if (s.damaged.has(c.id) && mendWaits(s.mends, c.id, now)) continue;
    if (s.held.get(c.id) !== c.hash) return waiting(s, rest, { for: "fetch", id: c.id, publishedAt: c.publishedAt }, { do: "fetch", run: run.id, id: c.id });
    // Already held as it is: the copy is current, so it is no longer "not updated". The clear reaches
    // the disk with this page's cursor, so a crash before that write repeats the page and clears it.
    if (s.notUpdated.has(c.id)) s = { ...s, notUpdated: new Set([...s.notUpdated].filter((x) => x !== c.id)) };
  }
  const page = run.page;
  if (page === null) return stay(s);
  const idle = { ...run, todo: [] };
  const last = !page.more;
  if (run.full && last) {
    const leftovers = [...s.held.keys(), ...s.damaged].filter((id) => !run.seen.has(id));
    if (leftovers.length > 0) return waiting(s, idle, { for: "write", then: { drop: leftovers } }, { do: "remove", run: run.id, ids: leftovers });
  }
  if ((!run.full || last) && !run.committed) {
    // A completed full resync clears every marker whose class it did not list, as the server's removal;
    // it takes effect only once the commit is on disk. An empty page clears nothing.
    const skipped = run.full ? new Set([...s.notUpdated].filter((id) => run.seen.has(id))) : s.notUpdated;
    return waiting(s, idle, { for: "write", then: { cursor: page.cursor, skipped } }, { do: "commit", run: run.id, account: run.account, cursor: page.cursor, skipped: [...skipped].sort() });
  }
  if (!last) {
    const next: Run = { ...idle, after: page.cursor, page: null, committed: false, wait: { for: "list" } };
    return { state: { ...s, run: next }, effects: [{ do: "list", run: run.id, after: page.cursor }] };
  }
  const mend = mendNext(s, run, (id) => mendWaits(s.mends, id, now));
  if (mend === null) {
    const done: SyncState = { ...s, run: null, failures: 0, status: "synced", listAt: run.mending ? s.listAt : now + SYNC_EVERY_MS };
    return later(done, mendWakeAt(done, now));
  }
  if (mend.do === "ask") return waiting(s, { ...idle, asked: new Set(run.asked).add(mend.id) }, { for: "fetch", id: mend.id, publishedAt: null }, { do: "fetch", run: run.id, id: mend.id });
  if (mend.do === "shed") return waiting(s, idle, { for: "write", then: { shed: mend.ids } }, { do: "remove", run: run.id, ids: mend.ids });
  return waiting(s, idle, { for: "write", then: { cursor: page.cursor, skipped: s.notUpdated } }, { do: "commit", run: run.id, account: run.account, cursor: page.cursor, skipped: [...s.notUpdated].sort() });
}

/** A write is on disk: the state says so, and the run waits for nothing. */
function applied(s: SyncState, run: Run, then: Applied): [SyncState, Run] {
  const free: Run = { ...run, wait: { for: "list" } };
  if ("cursor" in then) {
    const committed: Run = { ...free, committed: true, markers: then.skipped };
    return [{ ...s, account: run.account, cursor: then.cursor, notUpdated: then.skipped, run: committed }, committed];
  }
  const damaged = new Set(s.damaged);
  // The marker that took the class's place stays.
  if ("shed" in then) {
    for (const id of then.shed) damaged.delete(id);
    return [{ ...s, damaged, mends: mendsOf(s.mends, damaged), run: free }, free];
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
  return [{ ...s, held, published, notUpdated, damaged, mends: mendsOf(s.mends, damaged), run: free }, free];
}

function listed(s: SyncState, run: Run, a: ListResult, now: number): Step {
  if (a.kind === "resync") return run.full ? refused(s, { kind: "unexpected" }, now) : newRun({ ...s, run: null }, run.account, true);
  if (a.kind !== "page") return refused(s, a, now);
  const seen = run.full ? new Set([...run.seen, ...a.changes.filter((c) => !c.removed).map((c) => c.id)]) : run.seen;
  return advance(s, { ...run, page: { cursor: a.cursor, more: a.more }, todo: a.changes, committed: false, seen }, now);
}

function fetched(s: SyncState, run: Run, id: string, publishedAt: string | null, a: FetchResult, own: boolean, now: number): Step {
  if (a.kind === "class") return waiting(s, run, { for: "write", then: { set: [id, a.hash, publishedAt] } }, { do: "keep", run: run.id, account: run.account, id, hash: a.hash, publishedAt, document: a.document });
  // Removed since the page was listed: the cached copy goes now; its removal comes in a later page.
  if (a.kind === "not_found") return waiting(s, run, { for: "write", then: { drop: [id] } }, { do: "remove", run: run.id, ids: [id] });
  // Not a class to keep: skipped, and any cached copy stays as it is (and is marked not updated).
  if (a.kind === "unusable") return advance({ ...s, notUpdated: new Set(s.notUpdated).add(id) }, { ...run, asked: new Set(run.asked).add(id) }, now);
  if (!s.damaged.has(id) || a.kind === "gone" || a.kind === "expired") return refused(s, a, now);
  const next = askedLast({ ...s, mends: mendFailed(s.mends, id, a.kind === "retry" ? a.afterMs : null, now) }, id);
  // The class alone fails: it waits, and the run goes on with the others.
  if (own) return advance(next, { ...run, asked: new Set(run.asked).add(id) }, now);
  // No answer, or one about the token: the run ends. The class waits its own, longer, time, so the
  // next sync comes after the first wait and is not held up by it again.
  return refused({ ...next, failures: 0 }, a, now);
}

/** A write did not reach the disk: nothing of it counts as held, and the page is repeated later. */
function unwritten(s: SyncState, then: Applied, now: number): Step {
  const { state, effects } = refused(askedLast(s, "set" in then ? then.set[0] : null), { kind: "unexpected" }, now);
  return { state: { ...state, unsaved: true }, effects };
}

const sameFaults = (a: Faults | null, b: Faults | null): boolean => a === b || (a !== null && b !== null && a.folder === b.folder && a.none === b.none && a.lasting === b.lasting && sameIds(a.ids, b.ids));

/** The list was read. A damaged class is held no more; its file, or a mark in its place, and any skip marker it had, stay. */
function readBack(s: SyncState, found: readonly string[], faults: Faults | null, bare: readonly string[]): Step {
  const next = sameFaults(s.faults, faults) ? s : { ...s, faults };
  const ids = found.filter((id) => s.held.has(id));
  if (ids.length === 0) return stay(next);
  const without = (m: ReadonlyMap<string, string>): ReadonlyMap<string, string> => new Map([...m].filter(([id]) => !ids.includes(id)));
  const state: SyncState = { ...next, held: without(s.held), published: without(s.published), damaged: new Set([...s.damaged, ...ids]) };
  const stand = bare.filter((id) => ids.includes(id));
  return { state, effects: s.account === null || stand.length === 0 ? [] : [{ do: "stand", account: s.account, ids: stand }] };
}

export function step(s: SyncState, e: SyncEvent, now: number): Step {
  const run = s.run;
  switch (e.type) {
    case "loaded": {
      if (!s.unread || run !== null) return stay(s);
      // A read that worked ends the run of faults: the next fault waits only the first step.
      const read: SyncState = { ...s, unread: false, status: "unpaired", failures: 0, lasting: false };
      // A wipe asked before the cache was read, or left unfinished on disk, holds nothing.
      if (s.wipePending || e.wipePending) return stay({ ...emptied(read), wipePending: true });
      return stay({ ...read, account: e.account, owner: e.account, cursor: e.cursor, held: e.held, published: e.published, notUpdated: e.skipped, damaged: e.damaged });
    }
    case "unreadable": {
      // The files stay as they are; the read is tried again after the fault backoff.
      if (!s.unread) return stay(s);
      const failures = s.failures + 1;
      return later({ ...s, failures, lasting: e.lasting, status: "unavailable" }, now + backoffMs(failures));
    }
    case "read":
      return readBack(s, e.damaged, e.faults, e.bare ?? []);
    case "due":
      return due(s, e.credential, e.timed === true, now);
    case "listed":
      return run !== null && run.id === e.run && run.wait.for === "list" ? listed(s, run, e.answer, now) : stay(s);
    case "fetched":
      return run !== null && run.id === e.run && run.wait.for === "fetch" && run.wait.id === e.id ? fetched(s, run, e.id, run.wait.publishedAt, e.answer, e.own === true, now) : stay(s);
    case "written":
      if (run === null || run.id !== e.run || run.wait.for !== "write") return stay(s);
      if (!e.ok) return unwritten(s, run.wait.then, now);
      return advance(...applied(s, run, run.wait.then), now);
    case "wiped":
      return wiped(s, e.ok, now);
    case "forgotten":
      return forgotten(s);
    case "pin":
      // Only a class held now, as it is now, and never while a wipe waits.
      return !s.wipeAfterPin && !s.wipePending && !s.unread && s.held.get(e.id) === e.hash ? stay({ ...s, pinned: { id: e.id, hash: e.hash } }) : stay(s);
    case "unpin":
      if (s.pinned === null) return stay(s);
      if (s.wipeAfterPin) return wiping({ ...s, pinned: null });
      return stay({ ...s, pinned: null });
  }
}
