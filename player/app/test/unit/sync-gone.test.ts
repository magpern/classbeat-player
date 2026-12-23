// A saved class whose file is gone, or is not the one the app holds, after the list has loaded
// (docs/design/class-list.md, "A damaged saved class"): damaged like one that does not parse, with the
// real cache, the real list controller and a fake player API. Across a restart and an account change.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { screenOf } from "../../src/core/list/screen.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { classCache, CLASSES_DIR } from "../../src/main/sync/cache.ts";
import { NOW, PAIRED } from "./list-fixtures.ts";
import { ANN, BOB, diskRig, DOCS, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page, STAMP } from "./sync-fixtures.ts";

let r: DiskRig;
beforeEach(() => {
  r = diskRig();
  r.filled();
});
afterEach(() => r.end());

const older = document("Alpha, an older version");
/** What takes the class file away; the last two are whole class files that are not the one held. */
const LOSS: Readonly<Record<string, (id: string) => void>> = {
  "gone": (id) => rmSync(r.file(id)),
  "another version of the class": (id) => classCache(r.dir).keep(ANN, id, contentHash(older), older, STAMP),
  "another account's file": (id) => classCache(r.dir).keep(BOB, id, contentHash(DOCS[id]), DOCS[id], STAMP),
};
const titles = (s: SyncService): string[] => s.list().map((x) => x.title);
const cue = (s: SyncService): unknown[] => [s.view().status, s.view().incomplete, s.view().classes];

for (const [how, lose] of Object.entries(LOSS)) {
  test(`${how}, seen when the list is read: no row, the cue, and the next sync fetches it again`, async () => {
    const s = await r.start();
    assert.equal(titles(s).length, 3);
    lose(ID_A);
    const told = r.told;
    assert.deepEqual(titles(s), ["Bravo", "Charlie"]);
    assert.ok(r.told > told, "the watchers are told");
    assert.deepEqual(cue(s), ["synced", true, 2]);
    assert.equal(s.document(ID_A), null);
    assert.deepEqual([s.named(), s.spared()], [null, null], "no mix goes for it");
    assert.ok(!JSON.stringify(s.view()).includes(ID_A));
    await r.fire(SYNC_EVERY_MS);
    assert.deepEqual(r.fetched, [ID_A]);
    assert.deepEqual(titles(s), ["Alpha", "Bravo", "Charlie"]);
    assert.deepEqual(cue(s), ["synced", false, 3]);
    assert.equal(titles(await r.start()).length, 3);
    assert.deepEqual(r.fetched, [ID_A]);
  });

  test(`${how}, seen when the class is opened: it does not start, and the list says so`, async () => {
    const s = await r.start();
    const row = s.list()[0];
    lose(ID_A);
    assert.equal(s.pin(row.id, row.hash), null);
    assert.deepEqual([s.view().pinned, ...cue(s)], [null, "synced", true, 2]);
  });
}

for (const how of ["gone", "another version of the class"]) {
  test(`${how}, then a restart before it could be fetched: still damaged, and fetched by the first sync that can`, async () => {
    r.changes = () => OFFLINE;
    let s = await r.start();
    s.list();
    LOSS[how](ID_A);
    s.list();
    s = await r.start();
    assert.deepEqual([...cue(s), titles(s)], ["offline", true, 2, ["Bravo", "Charlie"]]);
    r.changes = (after) => ok(page([], after));
    s = await r.start();
    assert.deepEqual([r.fetched, titles(s).length, s.view().incomplete], [[ID_A], 3, false]);
    assert.deepEqual(r.deleted, []);
  });

  test(`${how}, and the mark for it cannot be written: the cursor waits for it`, async () => {
    const s = await r.start();
    LOSS[how](ID_A);
    r.failing.add("stand");
    s.list();
    r.classes.set(ID_A, err(500, {}));
    r.changes = (after) => ok(after < 6 ? page([changeOf(ID_B, 6, null)], 6) : page([], after));
    await r.fire(SYNC_EVERY_MS);
    assert.deepEqual([s.view().status, s.view().unsaved, r.onDisk().cursor], ["waiting", true, 5]);
    r.failing.clear();
    s.syncNow();
    await new Promise((x) => setTimeout(x, 15));
    assert.deepEqual([s.view().status, s.view().unsaved, r.onDisk().cursor], ["waiting", false, 6]);
    r.changes = () => OFFLINE;
    assert.equal((await r.start()).view().incomplete, true);
  });
}

test("a mark that could not be written is not written over the class once that is saved again", async () => {
  const s = await r.start();
  rmSync(r.file(ID_A));
  r.failing.add("stand");
  s.list();
  r.failing.clear();
  const v2 = document("Alpha two");
  r.classes.set(ID_A, ok(classBody(ID_A, v2, 6)));
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_A, 6, v2)], 6) : page([], after));
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([r.onDisk().cursor, titles(s)], [6, ["Alpha two", "Bravo", "Charlie"]]);
});

test("every class file gone, or the whole folder: the incomplete panel, and all are fetched again", async () => {
  for (const lose of [() => [ID_A, ID_B, ID_C].forEach((id) => rmSync(r.file(id))), () => rmSync(join(r.dir, CLASSES_DIR), { recursive: true })]) {
    r.fetched = [];
    const s = await r.start();
    lose();
    assert.deepEqual(titles(s), []);
    assert.deepEqual(cue(s), ["synced", true, 0]);
    assert.equal(s.view().unavailable, null);
    await r.fire(SYNC_EVERY_MS);
    assert.deepEqual([r.fetched, titles(s).length, s.view().incomplete], [[ID_A, ID_B, ID_C], 3, false]);
  }
});

test("the server has removed it, or its answer is no class to keep: as for any damaged class", async () => {
  let s = await r.start();
  rmSync(r.file(ID_A));
  s.list();
  r.classes.set(ID_A, err(404, { error: "not_found" }));
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([r.names(), s.view().incomplete], [[`${ID_B}.json`, `${ID_C}.json`], false]);
  rmSync(r.file(ID_B));
  s.list();
  r.classes.set(ID_B, ok({}));
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([r.names(), r.onDisk().skipped, s.view().incomplete], [[`${ID_C}.json`], [ID_B], true]);
  s = await r.start();
  assert.equal(s.view().incomplete, true);
});

for (const how of ["gone", "another version of the class"]) {
  test(`the class being played is ${how}: it plays on and keeps its row, with no cue, and the fetched copy takes over`, async () => {
    const s = await r.start();
    const opened = { ...EMPTY_SNAPSHOT, loadId: 1, doc: { class: {} } } as unknown as Snapshot;
    const list = createListController({ sync: s, pairing: { view: () => PAIRED }, account: () => ANN, open: () => opened, mix: () => MIX_DISABLED });
    const row = list.view().rows[0];
    assert.equal(list.start(row.id, row.hash), true);
    LOSS[how](ID_A);
    s.list();
    const seen = (): unknown[] => {
      const screen = screenOf(list.view(), { filter: "", selectedId: null, lastStartedId: null }, NOW);
      assert.ok(screen.body.kind === "list");
      return [screen.plate, screen.status?.text, screen.body.rows.map((x) => [x.title, x.tags]), screen.body.footer.button.label];
    };
    const playing = [null, "Up to date", [["Alpha", ["Playing now"]], ["Bravo", []], ["Charlie", []]], "Back to the class"];
    assert.deepEqual(seen(), playing);
    assert.equal(s.playing(), true);
    await r.fire(SYNC_EVERY_MS);
    assert.deepEqual([r.fetched, seen()], [[ID_A], playing]);
    list.release();
    assert.deepEqual([s.view().incomplete, titles(s).length], [false, 3]);
  });
}

test("another account pairs: its mark goes with the wipe, and nothing of it is asked for or shown", async () => {
  r.changes = () => OFFLINE;
  let s = await r.start();
  rmSync(r.file(ID_A));
  s.list();
  assert.equal((JSON.parse(readFileSync(r.file(ID_A), "utf8")) as { account: string }).account, ANN);
  r.changes = (after) => ok(page([], after));
  r.credential = pairedAs(BOB);
  assert.deepEqual([s.view().incomplete, titles(s)], [false, []]);
  s.syncNow();
  await new Promise((x) => setTimeout(x, 15));
  assert.deepEqual([r.names(), r.fetched, s.view().incomplete], [[], [], false]);
  // The same, with the app closed in between.
  r.credential = pairedAs(ANN);
  r.filled();
  rmSync(r.file(ID_A));
  classCache(r.dir).stand(ANN, ID_A);
  r.credential = pairedAs(BOB);
  s = await r.start();
  assert.deepEqual([r.names(), r.fetched, s.view().incomplete], [[], [], false]);
});

test("a file of another account in a class's place is not marked: the next start wipes for it, as before", async () => {
  r.changes = () => OFFLINE;
  const s = await r.start();
  LOSS["another account's file"](ID_A);
  const before = readFileSync(r.file(ID_A), "utf8");
  s.list();
  assert.equal(readFileSync(r.file(ID_A), "utf8"), before);
  assert.equal(classCache(r.dir).load().wipePending, true);
});

test("a file that cannot be read is neither gone nor another: nothing is marked, fetched or deleted", async () => {
  const s = await r.start();
  const before = readFileSync(r.file(ID_A), "utf8");
  r.unreadable.set(ID_A, "EACCES");
  s.list();
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([r.fetched, r.deleted, readFileSync(r.file(ID_A), "utf8")], [[], [], before]);
});

test("a mark is written only for an account and a class, and not while a wipe is unfinished", () => {
  const cache = classCache(r.dir);
  assert.throws(() => cache.stand("ann", ID_A));
  assert.throws(() => cache.stand(ANN, "../sync"));
  cache.mark();
  rmSync(r.file(ID_A));
  assert.throws(() => cache.stand(ANN, ID_A));
  assert.equal(existsSync(r.file(ID_A)), false);
});
