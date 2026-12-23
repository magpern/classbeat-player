// Runs class sync (core/sync/sync-model.ts): carries out its effects with the player API, the
// cache and one timer, and feeds the answers back in. One request at a time. The device token is
// read from the pairing for each request and goes only in that request, to the server that issued
// it. Nothing here logs: not a token, not a document, not an error.
import classSchema from "../../../../../schema/class-format/v1/class.schema.json" with { type: "json" };
import { aboutTheClass, isClassId, parseChanges, parseClass } from "../../core/sync/answers.ts";
import { heldNow } from "../../core/sync/sync-classes.ts";
import { INITIAL, step } from "../../core/sync/sync-model.ts";
import type { Effect, SyncEvent, SyncState } from "../../core/sync/sync-model.ts";
import { mixesNamed } from "../../core/mix/keep-policy.ts";
import { namedMixes, sparedMixes } from "../../core/sync/named-policy.ts";
import { classListView } from "../../core/sync/class-list.ts";
import { lastingFault } from "../../core/sync/fault-policy.ts";
import { viewFor } from "../../core/sync/view.ts";
import type { HttpAnswer } from "../../core/pairing/protocol.ts";
import type { BackendRequest } from "../pairing/http.ts";
import { createListReader } from "./list-reader.ts";
import type { SyncCredential, SyncDeps, SyncService } from "./service-types.ts";

export type { NamedMixes } from "../../core/sync/named-policy.ts";
export type { SyncCredential, SyncDeps, SyncService } from "./service-types.ts";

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
const listKey = (s: SyncState): readonly unknown[] => [s.account, s.held, s.published, s.notUpdated, s.pinned, s.status, s.wipePending, s.wipeAfterPin, s.lasting, s.damaged, s.faults, s.unsaved, s.hidden];
const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean => a.every((x, i) => x === b[i]);

export function createSyncService(d: SyncDeps): SyncService {
  let state: SyncState = INITIAL;
  let timer: unknown = null;
  let stopped = false;
  const queue: SyncEvent[] = [];
  let running = false;
  const listeners: (() => void)[] = [];
  /** Damaged classes whose mark is not on disk yet: written before the cursor moves again. */
  const unmarked = new Set<string>();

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
  /** Writes the marks that are still to be written, of the classes that are still damaged. Throws when one could not be. */
  const stand = (account: string): void => {
    for (const id of [...unmarked]) {
      if (state.damaged.has(id)) d.cache.stand(account, id);
      unmarked.delete(id);
    }
  };
  /** A write to the cache; its result goes back in as `written`. */
  const write = (run: number, fn: () => void): void => {
    reader.changing();
    dispatch({ type: "written", run, ok: attempt(fn) });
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
        return ask(e.run, c, { path: `/api/player/classes/${e.id}`, maxBodyBytes: MAX_CLASS_ANSWER_BYTES }, (a) => ({ type: "fetched", run: e.run, id: e.id, answer: parseClass(a, e.id, classSchema), own: aboutTheClass(a) }));
      }
      case "keep":
        return write(e.run, () => d.cache.keep(e.account, e.id, e.hash, e.document, e.publishedAt));
      case "date":
        return write(e.run, () => d.cache.date(e.account, e.id, e.hash, e.publishedAt));
      case "remove":
        return write(e.run, () => d.cache.remove(e.ids));
      case "commit":
        // Past a damaged class only once it is known to be damaged at the next start too.
        return write(e.run, () => {
          stand(e.account);
          d.cache.commit(e.account, e.cursor, e.skipped, e.again, heldNow(state));
        });
      case "stand":
        for (const id of e.ids) unmarked.add(id);
        // Tried again with the next cursor when it fails: until then only this run of the app knows.
        return void attempt(() => stand(e.account));
      case "wipe": {
        // Done only when the cache says so; otherwise tried again later and at every start.
        reader.changing();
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
            due(true);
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

  const due = (timed = false): void => {
    const c = d.credential();
    dispatch({ type: "due", credential: c === null ? null : { account: c.account, expired: c.expired }, timed });
  };

  /**
   * Whether anything cached may be shown or played: only under the pairing of the account it is of,
   * and never while a wipe waits. With no pairing, or while its account is not known, nothing is.
   */
  const serves = (): boolean => state.account !== null && !state.wipeAfterPin && !state.wipePending && d.credential()?.account === state.account;

  const reader = createListReader({
    cache: d.cache,
    state: () => state,
    serves,
    found: (damaged, faults, bare, hidden) => dispatch({ type: "read", damaged, faults, bare, hidden }),
    setTimer: d.setTimer,
    clearTimer: d.clearTimer,
  });
  return {
    start() {
      // A cache that cannot be read is neither used nor wiped: the model asks to read it again later.
      if (load()) due();
    },
    syncNow: () => due(),
    forgotten() {
      dispatch({ type: "forgotten" });
    },
    view: () => viewFor(state, d.credential()),
    playing: () => state.pinned !== null,
    list() {
      const docs = reader.read();
      return classListView(state, docs);
    },
    mixes: () => mixesNamed(reader.read().values()),
    spared() {
      const docs = reader.read();
      return sparedMixes(state, serves(), docs);
    },
    named: () => namedMixes(state, d.credential()?.account ?? null, reader.read),
    pin(id, seen) {
      const hash = state.held.get(id);
      // The version the instructor saw: a class that changed since is refused.
      if (hash === undefined || (seen !== undefined && seen !== hash)) return null;
      const found = reader.one(id);
      if (found === null) return null;
      dispatch({ type: "pin", id, hash });
      return state.pinned?.id === id && state.pinned.hash === hash ? found.document : null;
    },
    unpin() {
      dispatch({ type: "unpin" });
    },
    document: (id) => reader.one(id)?.document ?? null,
    oneLook: (fn) => reader.look(fn),
    watch(listener) {
      listeners.push(listener);
    },
    stop() {
      stopped = true;
      if (timer !== null) d.clearTimer(timer);
      timer = null;
      reader.stop();
    },
  };
}
