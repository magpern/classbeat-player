// A damaged saved class (docs/design/class-list.md, "A damaged saved class") with the real cache and
// a fake player API: it is never served, its file stays as the mark, the list is incomplete, and each
// sync asks for it again until it is replaced, removed or a skip marker, across a restart and never
// across a change of account.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { screenOf } from "../../src/core/list/screen.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { classCache, CLASSES_DIR, SYNC_FILE } from "../../src/main/sync/cache.ts";
import { NOW, PAIRED, view } from "./list-fixtures.ts";
import { ANN, BOB, DAMAGE, damage, diskRig, DOCS, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page } from "./sync-fixtures.ts";

let r: DiskRig;
beforeEach(() => {
  r = diskRig();
});
afterEach(() => r.end());

const titles = (s: SyncService): string[] => s.list().map((x) => x.title);
const UNUSABLE = ok({ class_id: ID_A });
const panelOf = (s: SyncService, expired = false): string | null => {
  const list = s.list();
  const { body } = screenOf(view({ rows: list.map((x) => ({ ...x, removed: false })), sync: s.view(), pairing: { ...PAIRED, pairAgain: expired } }), { filter: "", selectedId: null, lastStartedId: null }, NOW);
  return body.kind === "panel" ? body.panel.heading : null;
};

for (const [how, harm] of Object.entries(DAMAGE)) {
  test(`${how}, found at the start: marked, cued, never served, and fetched again by the first sync`, async () => {
    r.filled();
    harm(r.file(ID_A));
    const before = readFileSync(r.file(ID_A), "utf8");
    // Offline first: the mark and the cue stay, over a restart too.
    r.changes = () => OFFLINE;
    for (let i = 0; i < 2; i++) {
      const s = await r.start();
      assert.deepEqual(titles(s), ["Bravo", "Charlie"]);
      assert.deepEqual([s.view().status, s.view().incomplete, s.view().classes], ["offline", true, 2]);
      assert.equal(s.pin(ID_A), null);
      assert.equal(s.document(ID_A), null);
      assert.ok(!JSON.stringify(s.view()).includes(ID_A), "the view names no class that failed");
      assert.equal(readFileSync(r.file(ID_A), "utf8"), before, "the file is the mark");
    }
    assert.deepEqual(r.fetched, []);
    r.changes = (after) => ok(page([], after));
    const s = await r.start();
    assert.deepEqual(r.fetched, [ID_A], "asked for by its id, after an empty page");
    assert.deepEqual(titles(s), ["Alpha", "Bravo", "Charlie"]);
    assert.deepEqual([s.view().status, s.view().incomplete], ["synced", false]);
    // And it is as any class after the next start.
    const again = await r.start();
    assert.deepEqual(r.fetched, [ID_A]);
    assert.equal(titles(again).length, 3);
    assert.deepEqual(r.deleted, []);
  });

  test(`${how}, found after the load: the cue without a restart, and fetched again by the next sync`, async () => {
    r.filled();
    const s = await r.start();
    assert.equal(titles(s).length, 3);
    harm(r.file(ID_B));
    const told = r.told;
    assert.deepEqual(titles(s), ["Alpha", "Charlie"]);
    assert.ok(r.told > told, "the watchers are told");
    assert.deepEqual([s.view().status, s.view().incomplete, s.view().unavailable], ["synced", true, null]);
    assert.ok(existsSync(r.file(ID_B)));
    await r.fire(SYNC_EVERY_MS);
    assert.deepEqual(r.fetched, [ID_B]);
    assert.deepEqual(titles(s), ["Alpha", "Bravo", "Charlie"]);
    assert.equal(s.view().incomplete, false);
  });

  test(`${how}, found after the load, then a restart: still marked`, async () => {
    r.filled();
    harm(r.file(ID_B));
    r.changes = () => OFFLINE;
    const s = await r.start();
    s.list();
    const again = await r.start();
    assert.deepEqual([titles(again).length, again.view().incomplete], [2, true]);
  });
}

test("found when it is started, or read for its music files: the class does not start and the list is incomplete", async () => {
  r.filled();
  const s = await r.start();
  const row = s.list()[0];
  damage(r.file(ID_A));
  assert.equal(s.pin(row.id, row.hash), null);
  assert.deepEqual([s.view().pinned, s.view().incomplete], [null, true]);
  damage(r.file(ID_B));
  assert.equal(s.document(ID_B), null);
  assert.equal(s.view().classes, 1);
});

test("every saved class damaged: the incomplete panel, never No classes yet or the plate; offline and expired too", async () => {
  r.filled();
  for (const id of [ID_A, ID_B, ID_C]) damage(r.file(id));
  r.changes = () => OFFLINE;
  let s = await r.start();
  assert.equal(panelOf(s), "The class list is incomplete");
  assert.deepEqual([s.view().status, s.view().unavailable], ["offline", null]);
  r.credential = pairedAs(ANN, true);
  s = await r.start();
  assert.equal(s.view().status, "expired");
  assert.equal(panelOf(s, true), "The class list is incomplete");
  assert.deepEqual(r.fetched, [], "a pairing that ran out asks for nothing");
  // Each answer cannot be kept either.
  r.credential = pairedAs(ANN);
  r.changes = (after) => ok(page([], after));
  for (const id of [ID_A, ID_B, ID_C]) r.classes.set(id, ok({}));
  s = await r.start();
  assert.equal(s.view().status, "synced");
  assert.equal(panelOf(s), "The class list is incomplete");
});

test("an answer that is not a class: a skip marker on disk first, then the file goes, and the others are still fetched", async () => {
  r.filled();
  damage(r.file(ID_A));
  damage(r.file(ID_B));
  r.classes.set(ID_A, UNUSABLE);
  // The file cannot be removed yet: the marker is on disk, and the mark is still there.
  r.failing.add("remove");
  let s = await r.start();
  assert.deepEqual(r.fetched, [ID_A, ID_B]);
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 5, skipped: [ID_A] });
  assert.ok(existsSync(r.file(ID_A)));
  assert.deepEqual([titles(s), s.view().incomplete, s.view().unsaved], [["Bravo", "Charlie"], true, true]);
  r.failing.clear();
  s = await r.start();
  assert.equal(existsSync(r.file(ID_A)), false);
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 5, skipped: [ID_A] });
  assert.deepEqual([s.view().status, s.view().incomplete], ["synced", true]);
  // A skip marker like any other: not asked for again, and still cued after a restart.
  r.fetched = [];
  s = await r.start();
  assert.deepEqual([r.fetched, s.view().incomplete], [[], true]);
});

test("the marker cannot be written: the damaged file stays", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.classes.set(ID_A, UNUSABLE);
  const s = await r.start();
  assert.equal(s.view().status, "synced");
  r.filled();
  damage(r.file(ID_A));
  let commits = 0;
  const real = r.cache.bind(r);
  r.cache = () => {
    const c = real();
    // The page's own cursor is written; the marker after it is not.
    return { ...c, commit: (...a) => { if (++commits > 1) throw new Error("ENOSPC"); c.commit(...a); } };
  };
  const again = await r.start();
  assert.ok(existsSync(r.file(ID_A)));
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 5 });
  assert.deepEqual([again.view().status, again.view().unsaved, again.view().incomplete], ["waiting", true, true]);
});

test("an older-copy tag goes with the damaged row, and the skip marker with the class that is fetched", async () => {
  r.filled([ID_A, ID_B], [ID_A]);
  const s = await r.start();
  assert.equal(s.list()[0].notUpdated, true);
  damage(r.file(ID_A));
  s.list();
  assert.deepEqual([s.view().notUpdated, s.view().incomplete], [[], true]);
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual(s.list().map((x) => [x.title, x.notUpdated]), [["Alpha", false], ["Bravo", false]]);
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 5 }, "the marker is off the disk too");
});

test("not found, a removal, and a full resync that does not list it: the file goes and the cue with it", async () => {
  r.classes.set(ID_A, err(404, { error: "not_found" }));
  r.filled();
  damage(r.file(ID_A));
  let s = await r.start();
  assert.deepEqual([r.names(), s.view().incomplete, s.view().status], [[`${ID_B}.json`, `${ID_C}.json`], false, "synced"]);

  r.filled();
  damage(r.file(ID_A));
  r.fetched = [];
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_A, 6, null)], 6) : page([], after));
  s = await r.start();
  assert.deepEqual([r.fetched, existsSync(r.file(ID_A)), s.view().incomplete], [[], false, false]);

  r.filled();
  damage(r.file(ID_A));
  r.fetched = [];
  r.changes = (after) => (after === 5 ? err(409, { error: "resync_required", cursor: 0 }) : ok(page([changeOf(ID_B, 1, DOCS[ID_B]), changeOf(ID_C, 2, DOCS[ID_C])], 2)));
  s = await r.start();
  assert.deepEqual([r.fetched, existsSync(r.file(ID_A)), s.view().incomplete, titles(s)], [[], false, false, ["Bravo", "Charlie"]]);
});

test("a class published again replaces the damaged file from the page, with its time, and is asked for once", async () => {
  r.filled();
  damage(r.file(ID_A));
  const v2 = document("Alpha two");
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_A, 6, v2)], 6) : page([], after));
  r.classes.set(ID_A, ok(classBody(ID_A, v2, 6)));
  const s = await r.start();
  assert.deepEqual(r.fetched, [ID_A]);
  assert.deepEqual([titles(s)[0], s.view().incomplete], ["Alpha two", false]);
  assert.notEqual(s.list()[0].updated, null);
});

test("a class whose answer fails keeps the cue and does not hold up the others: they are fetched in the same sync", async () => {
  r.filled();
  for (const id of [ID_A, ID_B, ID_C]) damage(r.file(id));
  r.classes.set(ID_A, err(500, {}));
  const s = await r.start();
  assert.deepEqual([r.fetched, s.view().status, s.view().unsaved], [[ID_A, ID_B, ID_C], "waiting", false]);
  s.syncNow();
  await new Promise((x) => setTimeout(x, 20));
  assert.deepEqual(r.fetched, [ID_A, ID_B, ID_C, ID_A]);
  assert.deepEqual([titles(s), s.view().incomplete], [["Bravo", "Charlie"], true]);
});

test("a write that fails leaves the mark, and the next sync tries again", async () => {
  r.filled();
  damage(r.file(ID_A));
  const before = readFileSync(r.file(ID_A), "utf8");
  r.failing.add("keep");
  const s = await r.start();
  assert.deepEqual([s.view().status, s.view().unsaved, s.view().incomplete], ["waiting", true, true]);
  assert.equal(readFileSync(r.file(ID_A), "utf8"), before);
  r.failing.clear();
  s.syncNow();
  await new Promise((x) => setTimeout(x, 20));
  assert.deepEqual([titles(s).length, s.view().status, s.view().incomplete], [3, "synced", false]);
});

test("a folder in a class file's place is damaged, and the new copy takes its place", { skip: process.platform === "win32" }, async () => {
  r.filled();
  rmSync(r.file(ID_A));
  mkdirSync(join(r.file(ID_A), "inside"), { recursive: true });
  const s = await r.start();
  assert.deepEqual([titles(s).length, s.view().status, s.view().incomplete], [3, "synced", false]);
  assert.deepEqual(r.deleted, [r.file(ID_A)], "through the deletion that enters no link");
});

test("another account, with only damaged files: wiped, no mark, and nothing asked for", async () => {
  r.filled([ID_A, ID_B]);
  damage(r.file(ID_A));
  damage(r.file(ID_B));
  // Paired to Bob while the app was closed: Ann's marks are gone before Bob's first sync.
  r.credential = pairedAs(BOB);
  let s = await r.start();
  assert.deepEqual([r.names(), r.fetched, s.view().incomplete, titles(s)], [[], [], false, []]);
  s = await r.start();
  assert.deepEqual([r.fetched, s.view().incomplete], [[], false]);
});

test("another account while the app runs: its view never has the earlier one's mark", async () => {
  r.filled();
  r.changes = () => OFFLINE;
  damage(r.file(ID_A));
  const s = await r.start();
  assert.equal(s.view().incomplete, true);
  r.credential = pairedAs(BOB);
  assert.deepEqual([s.view().incomplete, s.view().classes, titles(s)], [false, 0, []]);
  r.credential = { ...pairedAs(ANN), account: null };
  assert.equal(s.view().incomplete, false, "whose pairing it is, is not known");
  r.credential = pairedAs(BOB);
  r.changes = (after) => ok(page([], after));
  s.syncNow();
  await new Promise((x) => setTimeout(x, 20));
  assert.deepEqual([r.names(), r.fetched], [[], []]);
});

test("the pairing ends, and the same account pairs again: the mark went with the wipe", async () => {
  r.filled();
  r.changes = () => OFFLINE;
  damage(r.file(ID_A));
  const s = await r.start();
  s.forgotten();
  assert.deepEqual([existsSync(r.dir), s.view().incomplete], [false, false]);
});

test("damaged files with no cursor file, or one that cannot be parsed, give no mark: the cache is wiped", async () => {
  for (const spoil of [(f: string) => rmSync(f), (f: string) => writeFileSync(f, "{")]) {
    r.filled([ID_A]);
    damage(r.file(ID_A));
    spoil(join(r.dir, SYNC_FILE));
    assert.deepEqual(classCache(r.dir).load(), { account: null, cursor: 0, held: new Map(), published: new Map(), skipped: new Set(), damaged: new Set(), wipePending: true });
    r.credential = pairedAs(BOB);
    const s = await r.start();
    assert.deepEqual([r.fetched, s.view().incomplete, existsSync(join(r.dir, CLASSES_DIR, `${ID_A}.json`))], [[], false, false]);
    r.credential = pairedAs(ANN);
  }
});

test("a damaged file that still names another account is never this one's mark", () => {
  r.filled([ID_A, ID_B]);
  writeFileSync(r.file(ID_A), readFileSync(r.file(ID_A), "utf8").replace(ANN, BOB).replace("Alpha", "Changed"));
  assert.equal(classCache(r.dir).load().wipePending, true);
});

test("a class damaged while it plays: it plays on, keeps its row, and is not removed; the fetched copy takes over", async () => {
  r.filled();
  const s = await r.start();
  const row = s.list()[0];
  assert.ok(s.pin(row.id, row.hash) !== null);
  damage(r.file(ID_A));
  assert.equal(titles(s).length, 2);
  assert.deepEqual([s.view().pinned, s.view().incomplete], [{ id: ID_A, after: "none" }, false]);
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([titles(s).length, s.view().pinned], [3, { id: ID_A, after: "none" }]);
  // Its answer cannot be kept: still not a removal by the server.
  damage(r.file(ID_A));
  s.list();
  r.classes.set(ID_A, UNUSABLE);
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual([existsSync(r.file(ID_A)), s.view().pinned], [false, { id: ID_A, after: "none" }]);
  s.unpin();
  assert.equal(s.view().incomplete, true);
});

test("no mix goes because a class is damaged: the list is not complete, not even once the class is a skip marker", async () => {
  r.filled();
  let s = await r.start();
  assert.deepEqual(s.named(), { account: ANN, mixes: ["mix_a", "mix_b", "mix_c"] });
  assert.deepEqual(s.spared(), ["mix_a", "mix_b", "mix_c"]);
  damage(r.file(ID_A));
  assert.deepEqual([s.named(), s.spared()], [null, null], "found by the very read that answers");
  assert.deepEqual([s.named(), s.spared()], [null, null]);
  r.classes.set(ID_A, UNUSABLE);
  s = await r.start();
  assert.deepEqual([s.view().status, existsSync(r.file(ID_A))], ["synced", false]);
  assert.deepEqual([s.named(), s.spared()], [null, null]);
});
