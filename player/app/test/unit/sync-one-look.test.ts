// One look at the class list reads and hashes each saved class at most once, whoever asks and whatever
// it finds (main/sync/list-reader.ts): counted at the disk, with the real sync, list and downloads ahead.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import { SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import { createPrefetch } from "../../src/main/mix/prefetch.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { PAIRED } from "./list-fixtures.ts";
import { ANN, damage, diskRig } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { ID_A, ID_B, ID_C } from "./sync-fixtures.ts";

const ALL = [ID_A, ID_B, ID_C];
let r: DiskRig;
let s: SyncService;
beforeEach(async () => {
  r = diskRig();
  r.filled();
  s = await r.start();
});
afterEach(() => r.end());

/** The class files `fn` read from the disk. */
function readsOf(fn: () => void): string[] {
  r.reads = [];
  fn();
  return [...r.reads].sort();
}

test("everything asked in one look is answered from one read, whichever comes first", () => {
  const asks = [() => s.list(), () => s.mixes(), () => s.spared(), () => s.named(), () => s.document(ID_B), () => s.document(ID_B)];
  for (const order of [asks, [...asks].reverse()]) assert.deepEqual(readsOf(() => s.oneLook(() => order.forEach((f) => f()))), ALL);
});

test("a look that finds a class damaged, gone or unreadable reads nothing twice, also when it is opened", () => {
  for (const harm of [() => damage(r.file(ID_A)), () => rmSync(r.file(ID_B)), () => r.unreadable.set(ID_C, "EIO")]) {
    harm();
    const reads = readsOf(() => assert.equal(s.oneLook(() => [s.named(), s.spared(), s.list()].length), 3));
    assert.deepEqual(reads, [...new Set(reads)]);
  }
  r.unreadable.clear();
  const row = s.list()[0];
  rmSync(r.file(ID_C));
  assert.deepEqual(readsOf(() => assert.equal(s.pin(row.id, row.hash), null)), [ID_C]);
});

test("the next look reads again: nothing found is kept from one to another, nor after one that threw", () => {
  assert.throws(() => s.oneLook(() => {
    s.list();
    throw new Error("a fault");
  }));
  damage(r.file(ID_A));
  assert.deepEqual(readsOf(() => assert.equal(s.list().length, 2)), ALL);
  assert.deepEqual(readsOf(() => s.list()), [ID_B, ID_C]);
});

test("the list window, with the music files of its rows: one read of each class", () => {
  const files = { view: () => (s.document(ID_A), s.document(ID_B), []), held: () => false, reset: () => undefined };
  const list = createListController({ sync: s, pairing: { view: () => PAIRED }, account: () => ANN, open: () => EMPTY_SNAPSHOT, mix: () => MIX_DISABLED, files });
  assert.deepEqual(readsOf(() => list.view()), ALL);
});

test("the sweep and the downloads after a sync: one read of each class for each look", async () => {
  const log: string[] = [];
  const prefetch = createPrefetch({
    cache: { download: (_a, m, o) => (log.push(`${m} ${String(o?.keep?.length)}`), Promise.resolve("complete")), evict: () => (log.push("evict"), Promise.resolve(0)) },
    view: () => ({ ...MIX_DISABLED, state: "signed_in" }),
    account: () => ANN,
    listed: () => s.mixes(),
    spared: () => s.spared(),
    named: () => s.named(),
    oneLook: (fn) => s.oneLook(fn),
    open: () => null,
  });
  assert.deepEqual(readsOf(() => prefetch.synced()), ALL);
  assert.deepEqual(log, ["evict", "mix_a 3"]);
  // Two more downloads, each with a look of its own, and the look that finds no more.
  await new Promise((x) => setImmediate(x));
  assert.deepEqual([log.slice(2), r.reads.length], [["mix_b 3", "mix_c 3"], 4 * 3]);
});

test("a class that sync keeps anew is read from the disk in the next look", async () => {
  damage(r.file(ID_A));
  s.list();
  await r.fire(SYNC_EVERY_MS);
  assert.deepEqual(readsOf(() => assert.equal(s.list().length, 3)), ALL);
});
