// Runs class sync (core/sync/sync-model.ts): carries out its effects with the player API, the
// cache and one timer, and feeds the answers back in. One request at a time. The device token is
// read from the pairing for each request and goes only in that request, to the server that issued
// it. Nothing here logs: not a token, not a document, not an error.
import classSchema from "../../../../../schema/class-format/v1/class.schema.json" with { type: "json" };
import { isClassId, parseChanges, parseClass } from "../../core/sync/answers.ts";
import { INITIAL, step } from "../../core/sync/sync-model.ts";
import type { Effect, SyncEvent, SyncState } from "../../core/sync/sync-model.ts";
import { mixesNamed } from "../../core/mix/keep-policy.ts";
import { namedMixes } from "../../core/sync/named-policy.ts";
import type { NamedMixes } from "../../core/sync/named-policy.ts";
import { classListView } from "../../core/sync/class-list.ts";
import type { ClassRow } from "../../core/sync/class-list.ts";
import { lastingFault } from "../../core/sync/fault-policy.ts";
import { viewFor } from "../../core/sync/view.ts";
import type { SyncView } from "../../core/sync/view.ts";
import type { HttpAnswer } from "../../core/pairing/protocol.ts";
import type { BackendCall, BackendRequest } from "../pairing/http.ts";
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

export type { NamedMixes } from "../../core/sync/named-policy.ts";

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
  /** The class list's rows: one per cached class that reads back with its hash, in title order. */
  list(): readonly ClassRow[];
  /** The Swedebeat mix ids the class list's classes name (core/mix/keep-policy.ts); nothing else of a document leaves. */
  mixes(): readonly string[];
  /**
   * The same with their account, only when the list is complete: the last sync finished, no sync
   * runs, no wipe waits, the pairing is the cached account's and every held class reads back. Else
   * null (core/sync/named-policy.ts). No class at all names no mix (an empty list); classes that
   * name no mix give null: the cache then deletes nothing for not being named.
   */
  named(): NamedMixes | null;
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

/** Changes asked per page, and the cap on a page's answer (500 changes with long source ids fit). */
export const PAGE_SIZE = 100;
export const MAX_PAGE_ANSWER_BYTES = 1024 * 1024;
/** An answer with a class document: a document is at most 1 MiB (ADR 0002, section 7). */
export const MAX_CLASS_ANSWER_BYTES = 2 * 1024 * 1024;

/** Runs `fn`; a fault in it stops nothing here. False when there was one. */
const attempt = (fn: () => void): boolean => {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
};

/** What the class list shows depends on these; a new Map or object means a change (the model never edits one in place). */
const listKey = (s: SyncState): readonly unknown[] => [s.account, s.held, s.published, s.notUpdated, s.pinned, s.status, s.wipePending, s.wipeAfterPin, s.lasting];
const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean => a.every((x, i) => x === b[i]);

export function createSyncService(d: SyncDeps): SyncService {
  let state: SyncState = INITIAL;
  let timer: unknown = null;
  let stopped = false;
  const queue: SyncEvent[] = [];
  let running = false;
  const listeners: (() => void)[] = [];

  /** The credential for a request of the running sync: only while it is still that account's. */
  const credentialFor = (run: number): SyncCredential | null => {
    const c = d.credential();
    return c !== null && !c.expired && state.run?.id === run && state.run.account === c.account ? c : null;
  };
  /** Another pairing has taken the place of the one a request was sent with. */
  const replaced = (sent: SyncCredential): boolean => {
    const c = d.credential();
    return c !== null && (c.account !== sent.account || c.token !== sent.token);
  };
  const ask = (run: number, c: SyncCredential, req: Omit<BackendRequest, "origin" | "token" | "method">, then: (a: HttpAnswer) => SyncEvent): void => {
    void d
      .call({ ...req, origin: c.origin, method: "GET", token: c.token })
      .catch((): HttpAnswer => ({ kind: "unreachable" }))
      .then((a) => {
        if (!replaced(c)) return dispatch(then(a));
        // The answer is about the old pairing: nothing of it is kept, and what it says of its token
        // is not reported, since the report would be taken as the new one's. Sync starts again at once.
        if (state.run?.id !== run) return;
        dispatch(then({ kind: "unreachable" }));
        due();
      });
  };
  /** A write to the cache; its result goes back in as `written`. */
  const write = (run: number, fn: () => void): void => {
    let ok = true;
    try {
      fn();
    } catch {
      ok = false;
    }
    dispatch({ type: "written", run, ok });
  };

  /** Reads the cache into the model; true when it could be read. A fault keeps every file. */
  const load = (): boolean => {
    let stored;
    try {
      stored = d.cache.load();
    } catch (e) {
      dispatch({ type: "unreadable", lasting: lastingFault(e) });
      return false;
    }
    dispatch({ type: "loaded", ...stored });
    return true;
  };

  function run(e: Effect): void {
    switch (e.do) {
      case "load":
        // Read at last: sync goes on as it would have at start.
        if (load()) due();
        return;
      case "list": {
        const c = credentialFor(e.run);
        if (c === null) return dispatch({ type: "listed", run: e.run, answer: { kind: "unexpected" } });
        return ask(e.run, c, { path: `/api/player/changes?after=${e.after}&limit=${PAGE_SIZE}`, maxBodyBytes: MAX_PAGE_ANSWER_BYTES }, (a) => ({ type: "listed", run: e.run, answer: parseChanges(a, e.after) }));
      }
      case "fetch": {
        const c = credentialFor(e.run);
        if (c === null || !isClassId(e.id)) return dispatch({ type: "fetched", run: e.run, id: e.id, answer: { kind: "unexpected" } });
        return ask(e.run, c, { path: `/api/player/classes/${e.id}`, maxBodyBytes: MAX_CLASS_ANSWER_BYTES }, (a) => ({ type: "fetched", run: e.run, id: e.id, answer: parseClass(a, e.id, classSchema) }));
      }
      case "keep":
        return write(e.run, () => d.cache.keep(e.account, e.id, e.hash, e.document, e.publishedAt));
      case "remove":
        return write(e.run, () => d.cache.remove(e.ids));
      case "commit":
        return write(e.run, () => d.cache.commit(e.account, e.cursor, e.skipped));
      case "wipe": {
        // Done only when the cache says so; otherwise tried again later and at every start.
        const ok = attempt(() => d.onWipe?.());
        return dispatch({ type: "wiped", ok: attempt(() => d.cache.wipe(ok)) });
      }
      case "mark":
        // Not marked, the wipe still follows the class being played.
        attempt(() => d.cache.mark());
        return void attempt(() => d.onWipe?.());
      case "identify":
        return d.identify();
      case "report":
        // The pairing acts on it or not; sync has already stopped.
        return void attempt(() => d.report(e.kind));
      case "wake":
        if (timer !== null) d.clearTimer(timer);
        timer = d.setTimer(
          () => {
            timer = null;
            due();
          },
          Math.max(0, e.at - d.now()),
        );
        return;
    }
  }

  function dispatch(e: SyncEvent): void {
    if (stopped) return;
    queue.push(e);
    if (running) return;
    running = true;
    const before = listKey(state);
    try {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const out = step(state, next, d.now());
        state = out.state;
        for (const effect of out.effects) run(effect);
      }
    } finally {
      running = false;
    }
    if (!sameKey(before, listKey(state))) for (const l of listeners) l();
  }

  const due = (): void => {
    const c = d.credential();
    dispatch({ type: "due", credential: c === null ? null : { account: c.account, expired: c.expired } });
  };

  /**
   * Whether anything cached may be shown or played: only under the pairing of the account it is of,
   * and never while a wipe waits. With no pairing, or while its account is not known, nothing is.
   */
  const serves = (): boolean => state.account !== null && !state.wipeAfterPin && !state.wipePending && d.credential()?.account === state.account;

  /** The documents the class list shows, by class id. */
  const listed = (): Map<string, Readonly<Record<string, unknown>>> => {
    const documents = new Map<string, Readonly<Record<string, unknown>>>();
    if (!serves()) return documents;
    for (const [id, hash] of state.held) {
      // Only the paired account's document that still has the hash it was kept with is listed.
      const found = d.cache.read(id);
      if (found !== null && found.hash === hash && found.account === state.account) documents.set(id, found.document);
    }
    return documents;
  };

  return {
    start() {
      // A cache that cannot be read is neither used nor wiped: the model asks to read it again later.
      if (load()) due();
    },
    syncNow: due,
    forgotten() {
      dispatch({ type: "forgotten" });
    },
    view: () => viewFor(state, d.credential()),
    playing: () => state.pinned !== null,
    list: () => classListView(state, listed()),
    mixes: () => mixesNamed(listed().values()),
    named: () => namedMixes(state, d.credential()?.account ?? null, listed),
    pin(id, seen) {
      const hash = state.held.get(id);
      // The version the instructor saw: a class that changed since is refused.
      if (seen !== undefined && seen !== hash) return null;
      const account = state.account;
      // Only the paired account's class, from a file that says it is that account's.
      if (hash === undefined || !serves()) return null;
      const found = d.cache.read(id);
      if (found === null || found.hash !== hash || found.account !== account) return null;
      dispatch({ type: "pin", id, hash });
      return state.pinned?.id === id && state.pinned.hash === hash ? found.document : null;
    },
    unpin() {
      dispatch({ type: "unpin" });
    },
    document(id) {
      // The guards of listed(), for one class.
      const hash = state.held.get(id);
      if (hash === undefined || !serves()) return null;
      const found = d.cache.read(id);
      return found !== null && found.hash === hash && found.account === state.account ? found.document : null;
    },
    watch(listener) {
      listeners.push(listener);
    },
    stop() {
      stopped = true;
      if (timer !== null) d.clearTimer(timer);
      timer = null;
    },
  };
}
