// A class file deleted or swapped while the app was closed (docs/design/class-list.md, "A damaged saved
// class"): noticed at the start from the list of held classes in sync.json. The real cache and list
// controller, a fake player API, hand-fired timers and the test's clock.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { screenOf } from "../../src/core/list/screen.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import { FIRST_BACKOFF_MS, SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import { classCache, CLASSES_DIR, SYNC_FILE } from "../../src/main/sync/cache.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { NOW, PAIRED } from "./list-fixtures.ts";
import { ANN, BOB, damage, diskRig, DOCS, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page, STAMP } from "./sync-fixtures.ts";

const ALL = [ID_A, ID_B, ID_C];
const older = document("Alpha, an older version");
let r: DiskRig;
/** Ann's three classes, in a list that a sync wrote; the app is closed again. */
beforeEach(async () => {
  r = diskRig();
  r.filled();
  (await r.start()).stop();
  assert.deepEqual([r.listed(), r.fetched], [hashes(ALL), []]);
});
afterEach(() => r.end());

const hashes = (ids: readonly string[]): Record<string, string> => Object.fromEntries(ids.map((id) => [id, contentHash(DOCS[id])]));
const titles = (s: SyncService): string[] => s.list().map((x) => x.title);
const cue = (s: SyncService): unknown[] => [s.view().status, s.view().incomplete, s.view().classes];
const cursorFile = (): string => readFileSync(join(r.dir, SYNC_FILE), "utf8");
const offline = (): void => void (r.changes = () => OFFLINE);
const online = (): void => void (r.changes = (after) => ok(page([], after)));
/** The status line, the second line, and the rows or the panel. */
const shown = (s: SyncService): unknown[] => {
  const list = createListController({ sync: s, pairing: { view: () => PAIRED }, account: () => ANN, open: () => EMPTY_SNAPSHOT, mix: () => MIX_DISABLED });
  const screen = screenOf(list.view(), { filter: "", selectedId: null, lastStartedId: null }, NOW);
  return [screen.status?.text, screen.second?.text ?? null, screen.body.kind === "list" ? screen.body.rows.map((x) => x.title) : screen.body.kind === "panel" ? screen.body.panel.heading : screen.body.kind];
};

const CLOSED: Readonly<Record<string, () => void>> = {
  "is gone": () => rmSync(r.file(ID_A)),
  "is another version": () => classCache(r.dir).keep(ANN, ID_A, contentHash(older), older, STAMP),
  "is a mark": () => classCache(r.dir).stand(ANN, ID_A),
  "does not parse": () => damage(r.file(ID_A)),
};
for (const [how, change] of Object.entries(CLOSED)) {
  test(`a class file that ${how} at the start: no row, the cue, and it is fetched again`, async () => {
    change();
    const before = r.names();
    offline();
    let s = await r.start();
    assert.deepEqual([titles(s), cue(s)], [["Bravo", "Charlie"], ["offline", true, 2]]);
    assert.deepEqual(shown(s), ["Offline", "List incomplete", ["Bravo", "Charlie"]]);
    assert.equal(s.document(ID_A), null);
    assert.equal(s.pin(ID_A, contentHash(older)), null);
    assert.deepEqual([s.named(), s.spared()], [null, null], "no mix goes for it");
    assert.deepEqual([r.names(), r.deleted], [before, []], "nothing is written or deleted for it");
    // The same at the next start, until the class is there again.
    s = await r.start();
    assert.deepEqual(cue(s), ["offline", true, 2]);
    online();
    s = await r.start();
    assert.deepEqual([r.fetched, titles(s), cue(s)], [[ID_A], ["Alpha", "Bravo", "Charlie"], ["synced", false, 3]]);
    s = await r.start();
    assert.deepEqual([r.fetched, r.listed(), cue(s)], [[ID_A], hashes(ALL), ["synced", false, 3]]);
  });

  test(`a class file that ${how} at the start, and cannot be fetched: it is still known after the cursor has moved`, async () => {
    change();
    r.changes = (after) => ok(after < 6 ? page([changeOf(ID_B, 6, null)], 6) : page([], after));
    r.classes.set(ID_A, err(500, {}));
    let s = await r.start();
    assert.deepEqual([r.onDisk().cursor, cue(s), r.listed()], [6, ["waiting", true, 1], { ...hashes([ID_C]), [ID_A]: null }]);
    offline();
    s = await r.start();
    assert.deepEqual([titles(s), s.view().incomplete], [["Charlie"], true]);
    online();
    r.classes.clear();
    s = await r.start();
    assert.deepEqual([titles(s), s.view().incomplete, r.listed()], [["Alpha", "Charlie"], false, hashes([ID_A, ID_C])]);
  });
}

test("every class file gone, or the whole folder: the incomplete panel, and all are fetched again", async () => {
  for (const lose of [() => ALL.forEach((id) => rmSync(r.file(id))), () => rmSync(join(r.dir, CLASSES_DIR), { recursive: true })]) {
    lose();
    offline();
    r.fetched = [];
    assert.deepEqual(shown(await r.start()), ["Offline", null, "The class list is incomplete"]);
    online();
    const s = await r.start();
    assert.deepEqual([[...r.fetched].sort(), titles(s).length, cue(s)], [ALL, 3, ["synced", false, 3]]);
  }
});

test("a mark deleted while the app was closed: the class is still known to be damaged", async () => {
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(500, {}));
  await r.start();
  assert.deepEqual(r.listed(), { ...hashes([ID_B, ID_C]), [ID_A]: null });
  rmSync(r.file(ID_A));
  r.classes.clear();
  offline();
  assert.equal((await r.start()).view().incomplete, true);
  // A whole class file in its place, of whichever version, is not the class that sync saved either.
  classCache(r.dir).keep(ANN, ID_A, contentHash(older), older, STAMP);
  assert.deepEqual(titles(await r.start()), ["Bravo", "Charlie"]);
  online();
  assert.deepEqual(titles(await r.start()), ["Alpha", "Bravo", "Charlie"]);
});

test("the server has removed it, or its answer is no class to keep: as for any damaged class", async () => {
  rmSync(r.file(ID_A));
  rmSync(r.file(ID_B));
  r.classes.set(ID_A, err(404, { error: "not_found" }));
  r.classes.set(ID_B, ok({}));
  let s = await r.start();
  assert.deepEqual([titles(s), r.onDisk().skipped, s.view().incomplete, r.listed()], [["Charlie"], [ID_B], true, hashes([ID_C])]);
  r.fetched = [];
  s = await r.start();
  assert.deepEqual([r.fetched, s.view().incomplete], [[], true]);
});

test("a file that cannot be read at the start decides nothing: the plate, no list, and nothing written, deleted or asked for", async () => {
  rmSync(r.file(ID_B));
  r.unreadable.set(ID_A, "EACCES");
  const before = [cursorFile(), r.names()];
  const pages = r.pages;
  const s = await r.start();
  assert.deepEqual([cue(s), titles(s)], [["unavailable", false, 0], []]);
  assert.deepEqual([[cursorFile(), r.names()], r.fetched, r.pages, r.deleted], [before, [], pages, []]);
  // Read at last: the one that is gone is noticed then.
  r.unreadable.clear();
  offline();
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([titles(s), s.view().incomplete], [["Alpha", "Charlie"], true]);
});

test("a class file that is not in the list is held, as before the list", async () => {
  const text = JSON.parse(cursorFile()) as { held: Record<string, string> };
  delete text.held[ID_C];
  writeFileSync(join(r.dir, SYNC_FILE), JSON.stringify(text));
  const s = await r.start();
  assert.deepEqual([titles(s).length, cue(s), r.fetched, r.listed()], [3, ["synced", false, 3], [], hashes(ALL)]);
});

test("a cursor file from before the list: what is there is held, and the next write fills the list", async () => {
  classCache(r.dir).commit(ANN, 5);
  assert.deepEqual(r.listed(), {});
  rmSync(r.file(ID_A));
  let s = await r.start();
  assert.deepEqual([titles(s), cue(s), r.fetched, r.listed()], [["Bravo", "Charlie"], ["synced", false, 2], [], hashes([ID_B, ID_C])]);
  rmSync(r.file(ID_B));
  s = await r.start();
  assert.deepEqual([r.fetched, titles(s)], [[ID_B], ["Bravo", "Charlie"]]);
});

test("an earlier version of the app writes the cursor file without the list: every class stays, and the list comes back", async () => {
  // What it writes at its first sync: the fields it knows. It has fetched one class anew in the meantime.
  const v2 = document("Alpha two");
  const cache = classCache(r.dir);
  cache.keep(ANN, ID_A, contentHash(v2), v2, STAMP);
  cache.commit(ANN, 7);
  assert.deepEqual(Object.keys(JSON.parse(cursorFile()) as object), ["v", "account", "cursor"]);
  const s = await r.start();
  assert.deepEqual([titles(s), cue(s), r.fetched], [["Alpha two", "Bravo", "Charlie"], ["synced", false, 3], []]);
  assert.deepEqual(r.listed(), { ...hashes([ID_B, ID_C]), [ID_A]: contentHash(v2) });
});

test("another account pairs while a listed class is gone: nothing of the first one is shown, asked for or left", async () => {
  for (const lose of [() => rmSync(r.file(ID_A)), () => ALL.forEach((id) => rmSync(r.file(id), { force: true }))]) {
    r.credential = pairedAs(ANN);
    r.filled();
    (await r.start()).stop();
    lose();
    r.fetched = [];
    r.credential = pairedAs(BOB);
    let s = await r.start();
    assert.deepEqual([r.names(), r.fetched, titles(s), s.view().incomplete], [[], [], [], false]);
    s = await r.start();
    assert.deepEqual([r.fetched, s.view().incomplete, r.onDisk()], [[], false, { v: 1, account: BOB, cursor: 0 }]);
  }
});

test("a file of another account in a listed class's place, or a list of another account: the cache is wiped, as before", async () => {
  classCache(r.dir).keep(BOB, ID_A, contentHash(DOCS[ID_A]), DOCS[ID_A], STAMP);
  const wiped = { account: null, cursor: 0, held: new Map(), published: new Map(), skipped: new Set(), damaged: new Set(), wipePending: true };
  assert.deepEqual(classCache(r.dir).load(), wiped);
  r.filled();
  writeFileSync(join(r.dir, SYNC_FILE), JSON.stringify({ v: 1, account: BOB, cursor: 5, held: hashes(ALL) }));
  assert.deepEqual(classCache(r.dir).load(), wiped);
  r.credential = pairedAs(BOB);
  const s = await r.start();
  assert.deepEqual([titles(s), r.fetched, r.names(), s.view().incomplete], [[], [], [], false]);
});

test("the start reads each class file once, as without the list", async () => {
  offline();
  for (const change of [() => undefined, CLOSED["is another version"], CLOSED["is gone"]]) {
    change();
    r.reads = [];
    await r.start();
    assert.deepEqual([...r.reads].sort(), r.names().map((n) => n.slice(0, -5)));
  }
});

test("a class published again while it was not answered for, then answered by its id: the next page brings its new date", async () => {
  const [v2, v3] = [document("Alpha two"), document("Alpha three")];
  const [T2, T3] = ["2026-11-02T10:00:00+00:00", "2026-11-03T10:00:00+00:00"];
  const updated = (s: SyncService): unknown => s.list().find((x) => x.id === ID_A)?.updated;
  for (const damaged of [false, true]) {
    r.filled();
    if (damaged) damage(r.file(ID_A));
    r.changes = (after) => ok(after < 6 ? page([{ ...changeOf(ID_A, 6, v2), published_at: T2 }], 6) : page([], after));
    r.classes.set(ID_A, err(500, {}));
    let s = await r.start();
    // Published again, and answered at its own time, before the changes are asked for again.
    r.classes.set(ID_A, ok(classBody(ID_A, v3, 7)));
    r.changes = (after) => ok(after < 8 ? page([{ ...changeOf(ID_A, 7, v3), published_at: T3 }, changeOf(ID_B, 8, null)], 8) : page([], after));
    r.fetched = [];
    await r.fire(FIRST_BACKOFF_MS);
    assert.deepEqual([r.fetched, titles(s)[0]], [[ID_A], "Alpha three"]);
    await r.fire(SYNC_EVERY_MS - FIRST_BACKOFF_MS);
    assert.deepEqual([r.fetched, updated(s), r.onDisk().cursor, titles(s)], [[ID_A], T3, 8, ["Alpha three", "Charlie"]]);
    s = await r.start();
    assert.deepEqual([updated(s), titles(s), s.view().incomplete, r.fetched], [T3, ["Alpha three", "Charlie"], false, [ID_A]]);
  }
});

test("a new date that cannot be written is tried again with its page; one for a file that cannot be read holds nothing up", async () => {
  const T2 = "2026-11-02T10:00:00+00:00";
  r.changes = (after) => ok(after < 6 ? page([{ ...changeOf(ID_A, 6, DOCS[ID_A]), published_at: T2 }], 6) : page([], after));
  r.failing.add("date");
  const s = await r.start();
  assert.deepEqual([s.view().status, s.view().unsaved, r.onDisk().cursor, s.list()[0].updated], ["waiting", true, 5, STAMP]);
  r.failing.clear();
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([s.view().status, r.onDisk().cursor, s.list()[0].updated, r.fetched], ["synced", 6, T2, []]);
  const text = readFileSync(r.file(ID_A), "utf8");
  r.changes = (after) => ok(after < 7 ? page([changeOf(ID_A, 7, DOCS[ID_A])], 7) : page([], after));
  r.unreadable.set(ID_A, "EACCES");
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([s.view().status, r.onDisk().cursor, readFileSync(r.file(ID_A), "utf8")], ["synced", 7, text]);
});
