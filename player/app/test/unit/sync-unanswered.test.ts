// A class on a page of changes that the server does not answer for (docs/design/class-list.md, "Refused
// or failing" and "Class could not be updated"): the other classes, and the next pages, arrive all the
// same. It is asked for by its id, less and less often, until it is answered, also after a restart. The
// real sync and cache over a fake player API, with hand-fired timers and the test's clock.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { FIRST_BACKOFF_MS, SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { classCache, SYNC_FILE } from "../../src/main/sync/cache.ts";
import { ANN, BOB, diskRig, DOCS, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page, STAMP } from "./sync-fixtures.ts";

let r: DiskRig;
beforeEach(() => {
  r = diskRig();
});
afterEach(() => r.end());

const titles = (s: SyncService): string[] => s.list().map((x) => x.title);
/** A, then B on the same page, then C on the next one. */
const twoPages = (after: number): HttpAnswer => ok(after < 2 ? page([changeOf(ID_A, 1, DOCS[ID_A]), changeOf(ID_B, 2, DOCS[ID_B])], 2, true) : after < 3 ? page([changeOf(ID_C, 3, DOCS[ID_C])], 3) : page([], after));

for (const [how, answer] of Object.entries({ "a server fault": err(500, {}), "an answer that is not JSON": ok(undefined), "another refusal": err(410, {}) })) {
  test(`${how} for a new class: the rest of its page and the next page arrive, the list is incomplete, and it comes later with its date`, async () => {
    r.changes = twoPages;
    r.classes.set(ID_A, answer);
    let s = await r.start();
    assert.deepEqual([r.fetched, titles(s)], [[ID_A, ID_B, ID_C], ["Bravo", "Charlie"]]);
    assert.deepEqual([s.view().status, s.view().incomplete, s.view().unsaved], ["waiting", true, false]);
    assert.deepEqual([s.named(), s.spared()], [null, null], "it may name a mix");
    assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 3, skipped: [ID_A], again: { [ID_A]: STAMP } });
    // Only the class at its own time; the changes at theirs.
    const pages = r.pages;
    await r.fire(FIRST_BACKOFF_MS);
    assert.deepEqual([r.pages, r.fetched.at(-1)], [pages, ID_A]);
    await r.fire(2 * FIRST_BACKOFF_MS);
    await r.fire(4 * FIRST_BACKOFF_MS);
    await r.fire(SYNC_EVERY_MS - 7 * FIRST_BACKOFF_MS);
    assert.deepEqual([r.pages, r.fetched.length], [pages + 1, 6]);
    // A restart asks at once, and still knows it.
    s = await r.start();
    assert.deepEqual([r.fetched.length, s.view().incomplete], [7, true]);
    r.classes.delete(ID_A);
    await r.fire(FIRST_BACKOFF_MS);
    assert.deepEqual([titles(s), s.view().status, s.view().incomplete], [["Alpha", "Bravo", "Charlie"], "synced", false]);
    assert.equal(s.list()[0].updated, STAMP);
    assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 3 });
  });
}

test("a newer version that is not answered for: the older copy stays, tagged, and is replaced once it is", async () => {
  r.filled();
  const v2 = document("Alpha two");
  r.changes = (after) => ok(after < 7 ? page([changeOf(ID_A, 6, v2), changeOf(ID_B, 7, null)], 7) : page([], after));
  r.classes.set(ID_A, err(503, {}));
  let s = await r.start();
  const rows = (): unknown[] => s.list().map((x) => [x.title, x.notUpdated]);
  assert.deepEqual(rows(), [["Alpha", true], ["Charlie", false]], "and the removal after it is applied");
  assert.deepEqual([s.view().status, s.view().incomplete], ["waiting", false]);
  s = await r.start();
  assert.deepEqual(rows(), [["Alpha", true], ["Charlie", false]]);
  r.classes.set(ID_A, ok(classBody(ID_A, v2, 6)));
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([rows(), s.view().status], [[["Alpha two", false], ["Charlie", false]], "synced"]);
});

test("then not a class to keep, or not found, or removed: it is asked for no more", async () => {
  r.filled();
  const start = async (): Promise<SyncService> => {
    r.changes = (after) => ok(after < 6 ? page([changeOf(ID_A, 6, document("Alpha two"))], 6) : page([], after));
    r.classes.set(ID_A, err(500, {}));
    classCache(r.dir).commit(ANN, 5);
    r.fetched = [];
    return r.start();
  };
  let s = await start();
  r.classes.set(ID_A, ok({}));
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([r.onDisk(), s.view().status, s.list()[0].notUpdated], [{ v: 1, account: ANN, cursor: 6, skipped: [ID_A] }, "synced", true]);
  await r.start();
  assert.equal(r.fetched.length, 2);
  await start();
  r.changes = (after) => ok(after < 7 ? page([changeOf(ID_A, 7, null)], 7) : page([], after));
  for (const ms of [1, 2, 4]) await r.fire(ms * FIRST_BACKOFF_MS);
  await r.fire(SYNC_EVERY_MS - 7 * FIRST_BACKOFF_MS);
  assert.deepEqual([r.onDisk(), [...r.timers].map((t) => t.ms)], [{ v: 1, account: ANN, cursor: 7 }, [SYNC_EVERY_MS]]);
  classCache(r.dir).keep(ANN, ID_A, contentHash(DOCS[ID_A]), DOCS[ID_A], STAMP);
  s = await start();
  r.classes.set(ID_A, err(404, { error: "not_found" }));
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([titles(s), r.onDisk()], [["Bravo", "Charlie"], { v: 1, account: ANN, cursor: 6 }]);
});

for (const [how, answer] of Object.entries({ "401": err(401, {}), "403": err(403, {}), "429": err(429, {}), "no connection": OFFLINE })) {
  test(`${how} stops the sync at that class: nothing is marked, and the page is asked for again`, async () => {
    r.changes = twoPages;
    r.classes.set(ID_A, answer);
    const s = await r.start();
    assert.deepEqual([r.fetched, r.names(), s.view().incomplete], [[ID_A], [], false]);
    r.classes.delete(ID_A);
    await r.fire(FIRST_BACKOFF_MS);
    assert.deepEqual([titles(s).length, s.view().status], [3, "synced"]);
  });
}

test("no connection for the same class again and again, while the server answers for the rest: they arrive", async () => {
  r.changes = twoPages;
  r.classes.set(ID_A, OFFLINE);
  const s = await r.start();
  await r.fire(FIRST_BACKOFF_MS);
  assert.equal(s.view().status, "offline");
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([titles(s), s.view().status, s.view().incomplete], [["Bravo", "Charlie"], "waiting", true]);
});

test("a full resync that no longer lists it lets go of it, and one that does keeps asking", async () => {
  for (const listed of [false, true]) {
    r.changes = twoPages;
    r.classes.set(ID_A, err(500, {}));
    classCache(r.dir).commit(ANN, 0);
    await r.start();
    r.changes = (after) => (after === 3 ? err(409, { error: "resync_required", cursor: 0 }) : ok(page([...(listed ? [changeOf(ID_A, 1, DOCS[ID_A])] : []), changeOf(ID_B, 2, DOCS[ID_B]), changeOf(ID_C, 4, DOCS[ID_C])], 4)));
    r.fetched = [];
    const s = await r.start();
    assert.equal(r.fetched.includes(ID_A), listed);
    assert.deepEqual([s.view().incomplete, "again" in r.onDisk()], [listed, listed]);
  }
});

test("another account: nothing of it is asked for, shown or kept", async () => {
  r.changes = twoPages;
  r.classes.set(ID_A, err(500, {}));
  await r.start();
  r.credential = pairedAs(BOB);
  r.changes = (after) => ok(page([], after));
  r.fetched = [];
  const s = await r.start();
  assert.deepEqual([r.fetched, r.names(), s.view().incomplete], [[], [], false]);
  await r.start();
  assert.deepEqual([r.fetched, r.onDisk()], [[], { v: 1, account: BOB, cursor: 0 }]);
});

test("on disk: only skipped classes are asked for again, and a time that is none is null", () => {
  r.filled();
  const cache = classCache(r.dir);
  cache.commit(ANN, 5, [ID_A], new Map([[ID_A, "x".repeat(50)], [ID_B, STAMP]]));
  assert.deepEqual(cache.load().again, new Map([[ID_A, null]]));
  for (const again of [[ID_A], "x", null, { [ID_B]: STAMP, "../x": STAMP }]) {
    writeFileSync(join(r.dir, SYNC_FILE), JSON.stringify({ v: 1, account: ANN, cursor: 5, skipped: [ID_A], again }));
    const { cursor, skipped, again: read } = cache.load();
    assert.deepEqual([cursor, skipped, read], [5, new Set([ID_A]), undefined]);
  }
});

test("a saved class whose hash is right and that the list cannot show: no row, the cue, and nothing asked for or deleted", async () => {
  r.filled();
  const odd = { ...DOCS[ID_B], songs: "none" };
  classCache(r.dir).keep(ANN, ID_B, contentHash(odd), odd, STAMP);
  const s = await r.start();
  const told = r.told;
  assert.deepEqual(titles(s), ["Alpha", "Charlie"]);
  assert.ok(r.told > told, "the watchers are told");
  assert.deepEqual([s.view().status, s.view().incomplete, s.view().classes, s.view().unavailable], ["synced", true, 2, null]);
  await r.fire(SYNC_EVERY_MS);
  s.list();
  assert.deepEqual([r.fetched, r.deleted, s.view().incomplete], [[], [], true]);
  // A newer version that can be shown ends it, and so does its removal.
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_B, 6, DOCS[ID_B])], 6) : page([], after));
  await r.fire(SYNC_EVERY_MS);
  assert.equal(s.view().incomplete, false);
  assert.equal(titles(s).length, 3);
  // Every class: the panel's state, not an empty list that is complete.
  for (const id of [ID_A, ID_B, ID_C]) classCache(r.dir).keep(ANN, id, contentHash(odd), odd, STAMP);
  classCache(r.dir).commit(ANN, 6);
  const all = await r.start();
  assert.deepEqual([titles(all), all.view().classes, all.view().incomplete, all.view().unavailable], [[], 0, true, null]);
  r.credential = pairedAs(BOB);
  assert.equal(all.view().incomplete, false);
});
