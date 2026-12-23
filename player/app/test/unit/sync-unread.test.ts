// A class file that cannot be read after the list has loaded (docs/design/class-list.md, "A class file
// that cannot be read on the desktop"): no row, the incomplete cue or the plate, nothing deleted,
// marked or fetched, and the list is read again by itself until the file can be read. The real list
// controller and class sync over a fake player API and a disk that fails when told to.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { screenOf } from "../../src/core/list/screen.ts";
import type { Screen } from "../../src/core/list/screen.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { FIRST_BACKOFF_MS, MAX_BACKOFF_MS, SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import type { ListController } from "../../src/main/list/list-controller.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { NOW, PAIRED } from "./list-fixtures.ts";
import { ANN, BOB, damage, diskRig, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, ID_A, ID_B, ID_C, ok, page } from "./sync-fixtures.ts";

let r: DiskRig;
let list: ListController;
let files: Map<string, string>;
beforeEach(() => {
  r = diskRig();
  r.filled();
  files = new Map([ID_A, ID_B, ID_C].map((id) => [id, readFileSync(r.file(id), "utf8")]));
});
afterEach(() => r.end());

async function open(): Promise<SyncService> {
  const sync = await r.start();
  const opened = { ...EMPTY_SNAPSHOT, loadId: 1, doc: { class: {} } } as unknown as Snapshot;
  list = createListController({ sync, pairing: { view: () => ({ ...PAIRED, pairAgain: r.credential?.expired === true }) }, account: () => r.credential?.account ?? null, open: () => opened, mix: () => MIX_DISABLED });
  assert.equal(list.view().rows.length, 3);
  return sync;
}
/** The screen once sync's next answer has the list read again. */
const screen = (): Screen => screenOf(list.view(), { filter: "", selectedId: null, lastStartedId: null }, NOW);
const shown = (): (string | null)[] => {
  const s = screen();
  return [s.plate?.headline ?? null, s.status?.text ?? null, s.body.kind === "panel" ? s.body.panel.heading : s.body.kind === "list" ? s.body.rows.map((x) => x.title).join(", ") : null];
};
/** Sync runs, so that the list is read again. */
async function resync(sync: SyncService): Promise<void> {
  sync.syncNow();
  await new Promise((x) => setTimeout(x, 15));
}
function nothingDone(): void {
  assert.deepEqual([r.fetched, r.deleted], [[], []]);
  for (const [id, text] of files) assert.equal(readFileSync(r.file(id), "utf8"), text);
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 5 });
}

test("one class cannot be read beside others: no row, the cue, and it is listed again by the timer alone", async () => {
  const sync = await open();
  r.unreadable.set(ID_B, "EIO");
  await resync(sync);
  assert.deepEqual(shown(), [null, "List incomplete", "Alpha, Charlie"]);
  assert.equal(screen().count, "2 classes");
  assert.equal(sync.named(), null);
  assert.equal(sync.spared(), null);
  assert.equal(sync.pin(ID_B), null);
  // Still not at the first try: the wait doubles, and a read for another reason does not change it.
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([...r.timers].map((t) => t.ms).sort((a, b) => a - b), [2 * FIRST_BACKOFF_MS, SYNC_EVERY_MS]);
  await resync(sync);
  list.view();
  assert.equal([...r.timers].filter((t) => t.ms === 2 * FIRST_BACKOFF_MS).length, 1);
  nothingDone();
  r.unreadable.clear();
  const pages = r.pages;
  await r.fire(2 * FIRST_BACKOFF_MS);
  assert.deepEqual(shown(), [null, "Up to date", "Alpha, Bravo, Charlie"]);
  assert.equal(r.pages, pages, "no sync was needed for it");
  assert.deepEqual([...r.timers].map((t) => t.ms), [SYNC_EVERY_MS]);
  nothingDone();
  // The next fault starts from the first wait again.
  r.unreadable.set(ID_B, "EIO");
  await resync(sync);
  list.view();
  assert.ok([...r.timers].some((t) => t.ms === FIRST_BACKOFF_MS));
});

test("the wait doubles to at most 30 minutes", async () => {
  const sync = await open();
  r.unreadable.set(ID_B, "EIO");
  await resync(sync);
  list.view();
  const waits: number[] = [];
  for (let i = 0; i < 9; i++) {
    // The sync's own timer is the other one.
    const t = [...r.timers].find((x) => x.ms !== SYNC_EVERY_MS)!;
    waits.push(t.ms);
    await r.fire(t.ms);
  }
  assert.deepEqual(waits.map((ms) => ms / FIRST_BACKOFF_MS), [1, 2, 4, 8, 16, 32, 60, 60, 60]);
  assert.equal(waits.at(-1), MAX_BACKOFF_MS);
});

test("no class can be read: the plate and no cue, lasting only when every fault is; back by the timer", async () => {
  const sync = await open();
  for (const id of files.keys()) r.unreadable.set(id, "EISDIR");
  r.unreadable.set(ID_C, "EIO");
  await resync(sync);
  assert.deepEqual(shown(), ["The saved classes could not be read", null, "Classes not available"]);
  assert.deepEqual([sync.view().classes, sync.view().incomplete, screen().second], [0, false, null]);
  r.unreadable.set(ID_C, "EISDIR");
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual(shown(), ["The saved classes cannot be reached", null, "Classes not available"]);
  nothingDone();
  r.unreadable.clear();
  await r.fire(2 * FIRST_BACKOFF_MS);
  assert.deepEqual(shown(), [null, "Up to date", "Alpha, Bravo, Charlie"]);
});

test("the class folder cannot be read: the plate, also with no class saved, and beside a damaged one", async () => {
  const sync = await open();
  r.folder = "EIO";
  await resync(sync);
  assert.deepEqual(shown(), ["The saved classes could not be read", null, "Classes not available"]);
  assert.deepEqual(sync.list(), []);
  nothingDone();
  r.folder = null;
  await r.fire(FIRST_BACKOFF_MS);
  assert.equal(shown()[1], "Up to date");
  damage(r.file(ID_A));
  await resync(sync);
  list.view();
  r.folder = "ENOTDIR";
  assert.deepEqual(sync.list(), []);
  assert.deepEqual(shown(), ["The saved classes cannot be reached", null, "Classes not available"]);
  r.folder = null;
  r.end();

  r = diskRig();
  r.filled([]);
  const empty = await r.start();
  r.folder = "EIO";
  empty.list();
  assert.deepEqual([empty.view().status, empty.view().incomplete], ["unavailable", false]);
});

test("damaged beside unreadable, with none to list: incomplete and no plate; the damaged one is fetched, the other not", async () => {
  const sync = await open();
  damage(r.file(ID_A));
  r.unreadable.set(ID_B, "EIO");
  r.unreadable.set(ID_C, "EIO");
  // The next sync's own list reading finds them; its asking is held off by a server that is away.
  r.changes = () => ({ kind: "unreachable" });
  await resync(sync);
  assert.deepEqual(shown(), [null, "Offline", "The class list is incomplete"]);
  r.changes = (after) => ok(page([], after));
  await resync(sync);
  assert.deepEqual(r.fetched, [ID_A]);
  assert.deepEqual(shown(), [null, "List incomplete", "Alpha"]);
  assert.deepEqual(r.deleted, []);
});

test("the pairing ran out: the list is still read again by itself", async () => {
  r.credential = pairedAs(ANN, true);
  const sync = await open();
  r.unreadable.set(ID_A, "EACCES");
  sync.list();
  assert.deepEqual(shown(), ["The pairing with ana@example.com has run out", null, "Bravo, Charlie"]);
  assert.equal(screen().second?.text, "List incomplete");
  r.unreadable.clear();
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual(shown(), ["The pairing with ana@example.com has run out", null, "Alpha, Bravo, Charlie"]);
  assert.equal(screen().second, null);
  assert.equal(r.pages, 0);
});

test("the class being played keeps its row, not tagged, with no plate and no cue of its own; another one gives the cue", async () => {
  const sync = await open();
  const row = list.view().rows[0];
  assert.equal(list.start(row.id, row.hash), true);
  for (const id of files.keys()) r.unreadable.set(id, "EIO");
  await resync(sync);
  const s = screen();
  assert.deepEqual([s.plate, s.status?.text], [null, "List incomplete"]);
  assert.ok(s.body.kind === "list");
  assert.deepEqual(s.body.rows.map((x) => [x.title, x.tags]), [["Alpha", ["Playing now"]]]);
  assert.equal(s.body.footer.button.label, "Back to the class");
  // Only its own file: nothing else is missing.
  r.unreadable.delete(ID_B);
  r.unreadable.delete(ID_C);
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual(shown(), [null, "Up to date", "Alpha, Bravo, Charlie"]);
  // A newer version came, and cannot be read either.
  const v2 = document("Alpha two");
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_A, 6, v2)], 6) : page([], after));
  r.classes.set(ID_A, ok(classBody(ID_A, v2, 6)));
  await resync(sync);
  const newer = screen();
  assert.ok(newer.body.kind === "list");
  assert.deepEqual([newer.body.rows[0].title, newer.body.rows[0].tags], ["Alpha", ["Playing now", "Newer version after this class"]]);
  // It has ended: with none readable now, the plate.
  r.unreadable.set(ID_B, "EIO");
  r.unreadable.set(ID_C, "EIO");
  list.release();
  assert.equal(shown()[0], "The saved classes could not be read");
  assert.deepEqual(r.deleted, []);
});

test("a class that cannot be read when it is started does not start, and the list says so", async () => {
  await open();
  const row = list.view().rows[1];
  r.unreadable.set(ID_B, "EIO");
  assert.equal(list.start(row.id, row.hash), false);
  assert.deepEqual(shown(), [null, "List incomplete", "Alpha, Charlie"]);
  nothingDone();
});

test("another pairing, none, and a stop: the fault is not shown and the reading ends", async () => {
  const sync = await open();
  r.unreadable.set(ID_A, "EIO");
  sync.list();
  assert.equal(sync.view().incomplete, true);
  r.credential = null;
  assert.equal(sync.view().incomplete, false);
  r.credential = pairedAs(BOB);
  assert.deepEqual([sync.view().incomplete, sync.view().status], [false, "unpaired"]);
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([...r.timers].map((t) => t.ms), [SYNC_EVERY_MS]);
  r.credential = pairedAs(ANN);
  sync.list();
  assert.equal(r.timers.size, 2);
  sync.stop();
  sync.list();
  assert.equal(r.timers.size, 0);
  assert.ok(existsSync(r.file(ID_A)));
});

test("the folder cannot be read at the start: nothing is loaded, marked or deleted", async () => {
  damage(r.file(ID_A));
  const before = readFileSync(r.file(ID_A), "utf8");
  r.unreadable.set(ID_B, "EIO");
  const sync = await r.start();
  assert.deepEqual([sync.view().status, sync.view().unavailable, sync.view().incomplete], ["unavailable", "passing", false]);
  assert.deepEqual([r.deleted, r.fetched, readFileSync(r.file(ID_A), "utf8")], [[], [], before]);
  r.unreadable.clear();
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([r.fetched, sync.list().length], [[ID_A], 3]);
});
