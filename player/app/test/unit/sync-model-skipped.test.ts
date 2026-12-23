// The skip markers of class sync's pure model (docs/design/class-list.md, "What each client keeps
// for the two cues"): they are written with the cursor, cleared by a verified copy, a removal or a
// completed full resync, and never by an empty page. Ids only; no document is kept.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Change, FetchResult, ListResult } from "../../src/core/sync/answers.ts";
import { INITIAL, step } from "../../src/core/sync/sync-model.ts";
import type { Credential, Effect, SyncEvent, SyncState } from "../../src/core/sync/sync-model.ts";
import { syncView, viewFor } from "../../src/core/sync/view.ts";
import { ID_A, ID_B, ID_C, STAMP } from "./sync-fixtures.ts";

const ACCOUNT = "a".repeat(64);
const H1 = `sha256:${"1".repeat(64)}`;
const H2 = `sha256:${"2".repeat(64)}`;
const PAIRED: Credential = { account: ACCOUNT, expired: false };
const OTHER: Credential = { account: "b".repeat(64), expired: false };
const cls = (id: string, position: number, hash = H1): Change => ({ id, removed: false, hash, publishedAt: STAMP, position });
const gone = (id: string, position: number): Change => ({ id, removed: true, hash: null, publishedAt: STAMP, position });
const pageOf = (changes: Change[], cursor: number, more = false): ListResult => ({ kind: "page", changes, cursor, more });
const unusable: FetchResult = { kind: "unusable" };
const kept = (hash: string): FetchResult => ({ kind: "class", hash, document: { format_version: "1.0" } });

/** The model at rest after a load: `held` classes and `skipped` markers on disk at `cursor`. */
function rig(held: [string, string][], skipped: string[], cursor = 1, account: string | null = ACCOUNT) {
  let state: SyncState = INITIAL;
  let effects: readonly Effect[] = [];
  const send = (e: SyncEvent): readonly Effect[] => {
    const out = step(state, e, 1000);
    state = out.state;
    effects = out.effects;
    return effects;
  };
  const r = {
    send,
    get state() {
      return state;
    },
    get effects() {
      return effects;
    },
    listed: (answer: ListResult) => send({ type: "listed", run: state.run?.id ?? -1, answer }),
    fetched: (id: string, answer: FetchResult) => send({ type: "fetched", run: state.run?.id ?? -1, id, answer }),
    written: (ok = true) => send({ type: "written", run: state.run?.id ?? -1, ok }),
    /** Writes until the run ends; the commits it asked for. */
    drain: (): Effect[] => {
      const commits: Effect[] = [];
      for (let i = 0; i < 20 && state.run !== null; i++) {
        commits.push(...effects.filter((e) => e.do === "commit"));
        r.written();
      }
      return commits;
    },
    view: () => syncView(state),
  };
  send({ type: "loaded", account, cursor, held: new Map(held), published: new Map([...held].map(([id]) => [id, STAMP])), skipped: new Set(skipped), damaged: new Set(), wipePending: false });
  send({ type: "due", credential: PAIRED });
  return r;
}

test("markers loaded with the cache are the state: a tag for a held class, incomplete for one with no copy", () => {
  const r = rig([[ID_A, H1]], [ID_A, ID_B]);
  assert.deepEqual(r.view().notUpdated, [ID_A]);
  assert.equal(r.view().incomplete, true);
  // The view carries no id of a class that has no copy.
  assert.ok(!JSON.stringify(r.view()).includes(ID_B));
});

test("an unusable answer is committed in the same write as the page's cursor, ids only", () => {
  const r = rig([[ID_A, H1]], []);
  r.listed(pageOf([cls(ID_A, 2, H2), cls(ID_B, 3, H1)], 3));
  assert.deepEqual(r.fetched(ID_A, unusable), [{ do: "fetch", run: 1, id: ID_B }]);
  assert.deepEqual(r.fetched(ID_B, unusable), [{ do: "commit", run: 1, account: ACCOUNT, cursor: 3, skipped: [ID_A, ID_B] }]);
  // Nothing is on disk as a marker until the commit says so; the view shows them now.
  assert.equal(r.view().incomplete, true);
  r.written();
  assert.equal(r.state.cursor, 3);
});

test("a failed commit leaves the cursor and the disk's markers as they were", () => {
  const r = rig([], [ID_B]);
  r.listed(pageOf([cls(ID_A, 2)], 2));
  r.fetched(ID_A, unusable);
  assert.equal(r.state.cursor, 1);
  r.written(false);
  assert.equal(r.state.cursor, 1);
  assert.equal(r.state.run, null);
});

test("an entry already held and verified at the same hash clears the marker, in that page's commit", () => {
  const r = rig([[ID_A, H2]], [ID_A], 1);
  assert.deepEqual(r.listed(pageOf([cls(ID_A, 2, H2)], 2)), [{ do: "commit", run: 1, account: ACCOUNT, cursor: 2, skipped: [] }]);
  r.written();
  assert.deepEqual(r.view().notUpdated, []);
});

test("an empty page, and a page of other ids, clear nothing", () => {
  const r = rig([[ID_A, H1]], [ID_A, ID_B]);
  assert.deepEqual(r.listed(pageOf([], 1)), [{ do: "commit", run: 1, account: ACCOUNT, cursor: 1, skipped: [ID_A, ID_B] }]);
  r.drain();
  r.send({ type: "due", credential: PAIRED });
  r.listed(pageOf([cls(ID_C, 5)], 5));
  assert.deepEqual(r.effects, [{ do: "fetch", run: 2, id: ID_C }]);
  assert.deepEqual(r.fetched(ID_C, kept(H1)), [{ do: "keep", run: 2, account: ACCOUNT, id: ID_C, hash: H1, publishedAt: STAMP, document: { format_version: "1.0" } }]);
  r.written();
  assert.deepEqual(r.effects, [{ do: "commit", run: 2, account: ACCOUNT, cursor: 5, skipped: [ID_A, ID_B] }]);
});

test("a later unusable answer for the same id leaves the marker", () => {
  const r = rig([[ID_A, H1]], [ID_A]);
  r.listed(pageOf([cls(ID_A, 2, H2)], 2));
  assert.deepEqual(r.fetched(ID_A, unusable), [{ do: "commit", run: 1, account: ACCOUNT, cursor: 2, skipped: [ID_A] }]);
});

test("a verified copy kept, and a removal, each clear their marker", () => {
  const r = rig([[ID_A, H1]], [ID_A, ID_B]);
  r.listed(pageOf([cls(ID_A, 2, H2), gone(ID_B, 3)], 3));
  r.fetched(ID_A, kept(H2));
  r.written();
  assert.deepEqual(r.effects, [{ do: "remove", run: 1, ids: [ID_B] }]);
  r.written();
  assert.deepEqual(r.effects, [{ do: "commit", run: 1, account: ACCOUNT, cursor: 3, skipped: [] }]);
  r.written();
  assert.equal(r.view().incomplete, false);
  assert.deepEqual(r.view().notUpdated, []);
});

test("in the middle of a full resync nothing is committed and no marker for an unlisted class is cleared yet", () => {
  const r = rig([[ID_A, H1], [ID_B, H1]], [ID_B, ID_C], 50);
  r.listed({ kind: "resync" });
  assert.deepEqual(r.listed(pageOf([cls(ID_A, 1)], 1, true)), [{ do: "list", run: 2, after: 1 }]);
  assert.deepEqual([...r.state.notUpdated].sort(), [ID_B, ID_C]);
  assert.equal(r.state.cursor, 50);
});

test("a full resync clears only when it completes; one listed as unusable again keeps its marker", () => {
  const r = rig([[ID_B, H1]], [ID_B, ID_C], 50);
  r.listed({ kind: "resync" });
  r.listed(pageOf([cls(ID_B, 1, H2)], 1, true));
  r.fetched(ID_B, unusable);
  // The last page: nothing more is listed. B was listed (and failed again); C was not, so it goes.
  const out = r.listed(pageOf([], 1));
  assert.deepEqual(out, [{ do: "commit", run: 2, account: ACCOUNT, cursor: 1, skipped: [ID_B] }]);
  // Until the commit is on disk the state keeps C; a failed commit clears nothing.
  assert.ok(r.state.notUpdated.has(ID_C));
  r.written(false);
  assert.ok(r.state.notUpdated.has(ID_C));
  assert.equal(r.state.cursor, 50);
});

test("a full resync that fails part-way clears no marker", () => {
  const r = rig([[ID_A, H1]], [ID_B, ID_C], 50);
  r.listed({ kind: "resync" });
  r.listed(pageOf([cls(ID_A, 1)], 1, true));
  r.send({ type: "listed", run: 2, answer: { kind: "offline" } });
  assert.equal(r.state.run, null);
  assert.deepEqual([...r.state.notUpdated].sort(), [ID_B, ID_C]);
  assert.equal(r.state.cursor, 50);
});

test("a completed full resync commits the cleared set once it is done", () => {
  const r = rig([[ID_A, H1]], [ID_A, ID_C], 50);
  r.listed({ kind: "resync" });
  const out = r.listed(pageOf([cls(ID_A, 1)], 1));
  assert.deepEqual(out, [{ do: "commit", run: 2, account: ACCOUNT, cursor: 1, skipped: [] }]);
  r.written();
  assert.equal(r.view().incomplete, false);
  assert.deepEqual(r.view().notUpdated, []);
});

test("a wipe, the pairing ending and another account's cache clear every marker", () => {
  const forgotten = rig([[ID_A, H1]], [ID_A, ID_B]);
  forgotten.send({ type: "forgotten" });
  assert.equal(forgotten.state.notUpdated.size, 0);
  assert.equal(forgotten.view().incomplete, false);
  const other = rig([[ID_A, H1]], [ID_A, ID_B]);
  other.listed(pageOf([], 1));
  other.drain();
  assert.deepEqual([...other.state.notUpdated], [ID_A, ID_B]);
  assert.deepEqual(other.send({ type: "due", credential: OTHER }), [{ do: "wipe" }]);
  assert.equal(other.state.notUpdated.size, 0);
  assert.equal(other.state.held.size, 0);
  other.send({ type: "wiped", ok: true });
  assert.deepEqual(other.send({ type: "due", credential: OTHER }), [{ do: "list", run: 2, after: 0 }]);
  assert.deepEqual(other.listed(pageOf([], 0)), [{ do: "commit", run: 2, account: OTHER.account, cursor: 0, skipped: [] }]);
});

for (const [how, answer] of [["a page", pageOf([], 0)], ["no answer", { kind: "offline" }]] as const)
  test(`markers of a first page that stopped before its cursor never pass to another account (${how})`, () => {
    const r = rig([], [], 0, null);
    r.listed(pageOf([cls(ID_A, 1), cls(ID_B, 2)], 2));
    r.fetched(ID_A, unusable);
    r.fetched(ID_B, { kind: "expired" });
    assert.deepEqual([r.state.account, r.state.owner, [...r.state.notUpdated]], [null, ACCOUNT, [ID_A]]);
    // Expired, then no pairing at all, then another account's: the markers go before its first run.
    r.send({ type: "due", credential: null });
    assert.deepEqual(r.send({ type: "due", credential: OTHER }), [{ do: "wipe" }]);
    assert.deepEqual([r.state.owner, r.state.status, r.state.notUpdated.size], [null, "unpaired", 0]);
    r.send({ type: "wiped", ok: true });
    r.send({ type: "due", credential: OTHER });
    const out = r.listed(answer);
    if (answer.kind === "page") assert.deepEqual(out, [{ do: "commit", run: 2, account: OTHER.account, cursor: 0, skipped: [] }]);
    assert.equal(r.view().incomplete, false);
  });

test("another account's view of the state is that of a sync not begun; the account's own, and no pairing's, are the state's", () => {
  const r = rig([[ID_A, H1]], [ID_A, ID_B]);
  assert.deepEqual(viewFor(r.state, OTHER), syncView(INITIAL));
  assert.deepEqual(viewFor(r.state, { account: null }), syncView(INITIAL), "nor for a pairing whose account is not known");
  assert.deepEqual(viewFor({ ...INITIAL, status: "unavailable", lasting: true }, { account: null }), syncView(INITIAL), "nor of what its cache is like");
  assert.deepEqual(viewFor(r.state, { account: ACCOUNT }), r.view());
  assert.deepEqual(viewFor(r.state, null), r.view());
});
