// Class sync's edge with the real cache in a temporary folder and a fake player API (docs/design/
// class-list.md, "What each client keeps for the two cues"): a class whose newer version is rejected
// as unusable is remembered across a restart, with or without an older verified copy; a later
// verified copy, a removal, a completed full resync, a wipe or another account clears it; an empty
// page does not; and a crash before the cursor is written leaves nothing half done. No network.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import { classCache, CLASSES_DIR, SYNC_FILE } from "../../src/main/sync/cache.ts";
import type { ClassCache } from "../../src/main/sync/cache.ts";
import { createSyncService } from "../../src/main/sync/service.ts";
import type { SyncCredential, SyncService } from "../../src/main/sync/service.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ok, page } from "./sync-fixtures.ts";

const ANN = "a".repeat(64);
const BOB = "b".repeat(64);
const TOKEN = `cbp_dev_${"t".repeat(43)}`;
const credentialOf = (account: string): SyncCredential => ({ origin: "https://classbeat.example", token: TOKEN, account, expired: false });

let dir: string;
let credential: SyncCredential | null;
let now: number;
let asked: string[];
let services: SyncService[];
/** What the fake API answers: the changes after a cursor, and each class's answer. */
let changes: (after: number) => HttpAnswer;
let classes: Map<string, HttpAnswer>;

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "cbp-skipped-")), "class-cache");
  credential = credentialOf(ANN);
  now = 1_000_000;
  asked = [];
  services = [];
  changes = (after) => ok(page([], after));
  classes = new Map();
});
afterEach(() => {
  for (const s of services) s.stop();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

const V1 = document("Version one");
const V2 = document("Version two");
const H1 = contentHash(V1);
const H2 = contentHash(V2);
/** A class answer whose stated hash is not its document's: the player rejects it as unusable. */
const REJECTED = ok({ ...classBody(ID_A, document("Rejected title"), 2), content_hash: contentHash(document("Another")) });

function service(cache: ClassCache = classCache(dir)): SyncService {
  const s = createSyncService({
    now: () => now,
    call: async (req): Promise<HttpAnswer> => {
      asked.push(req.path);
      const url = new URL(req.path, "http://x");
      if (url.pathname === "/api/player/changes") return changes(Number(url.searchParams.get("after")));
      const id = /\/classes\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1] ?? "";
      return classes.get(id) ?? err(404, { error: "not_found" });
    },
    cache,
    credential: () => credential,
    identify: () => undefined,
    report: () => assert.fail("nothing to report"),
    setTimer: () => undefined,
    clearTimer: () => undefined,
  });
  services.push(s);
  return s;
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 15));
async function run(cache?: ClassCache): Promise<SyncService> {
  const s = service(cache);
  s.start();
  await settle();
  return s;
}
/** The cursor file, without its list of the held classes. */
const onDisk = (): Record<string, unknown> => {
  const rest = JSON.parse(readFileSync(join(dir, SYNC_FILE), "utf8")) as Record<string, unknown>;
  delete rest.held;
  return rest;
};
/** The cache as a finished earlier run left it: a verified v1 of A at a cursor. */
function withV1(cursor = 1, skipped: string[] = []): void {
  const cache = classCache(dir);
  cache.keep(ANN, ID_A, H1, V1, "2026-11-01T10:00:00+00:00");
  cache.commit(ANN, cursor, skipped);
}
const aV2Page = (): void => {
  changes = (after) => ok(after === 0 ? page([], 0) : after < 2 ? page([{ ...changeOf(ID_A, 2, V2) }], 2) : page([], after));
};

test("a verified v1 and an unusable v2: after a restart and an empty page, v1 plays and keeps the older-copy cue", async () => {
  withV1(1);
  aV2Page();
  classes.set(ID_A, REJECTED);
  const first = await run();
  assert.deepEqual(first.view().notUpdated, [ID_A]);
  assert.equal(first.view().incomplete, false);
  // The cursor moved past the rejected change, and the marker went to disk in the same file.
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 2, skipped: [ID_A] });
  first.stop();
  // A new service on the same folder, and an empty page at that cursor.
  asked = [];
  const again = await run();
  assert.ok(asked.some((p) => p.startsWith("/api/player/changes?after=2")));
  assert.ok(!asked.some((p) => p.includes("/classes/")), "an empty page fetches nothing");
  assert.equal(again.view().status, "synced");
  assert.deepEqual(again.view().notUpdated, [ID_A]);
  const rows = again.list();
  assert.deepEqual(rows.map((r) => [r.id, r.hash, r.title, r.notUpdated]), [[ID_A, H1, "Version one", true]]);
  assert.ok(again.pin(ID_A) !== null, "v1 stays playable");
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 2, skipped: [ID_A] });
});

test("with no verified copy, the list is incomplete, across a restart, and nothing of the rejected class is shown", async () => {
  aV2Page();
  changes = (after) => ok(after < 2 ? page([changeOf(ID_A, 2, V2)], 2) : page([], after));
  classes.set(ID_A, REJECTED);
  const first = await run();
  assert.equal(first.view().incomplete, true);
  assert.equal(first.view().status, "synced");
  assert.deepEqual(first.list(), []);
  assert.equal(existsSync(join(dir, CLASSES_DIR, `${ID_A}.json`)), false, "the rejected document is not kept");
  first.stop();
  const again = await run();
  assert.equal(again.view().incomplete, true);
  assert.deepEqual(again.list(), []);
  const shown = JSON.stringify([again.view(), again.list()]);
  assert.ok(!shown.includes("Rejected title") && !shown.includes(ID_A) && !shown.includes("Version two"));
  assert.equal(again.mixes().length, 0);
});

test("a later verified copy clears the cue, and it stays clear after a restart", async () => {
  withV1(1);
  aV2Page();
  classes.set(ID_A, REJECTED);
  (await run()).stop();
  // The server publishes a v2 that verifies (another change after the marker's cursor).
  changes = (after) => ok(after < 3 ? page([changeOf(ID_A, 3, V2)], 3) : page([], after));
  classes.set(ID_A, ok(classBody(ID_A, V2, 3)));
  now += 3_600_000;
  const healed = await run();
  assert.deepEqual(healed.view().notUpdated, []);
  assert.equal(healed.view().incomplete, false);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 3 });
  healed.stop();
  assert.deepEqual((await run()).list().map((r) => [r.hash, r.notUpdated]), [[H2, false]]);
});

test("a removal clears the cue for a class with no copy", async () => {
  classCache(dir).commit(ANN, 2, [ID_A]);
  assert.equal((await run()).view().incomplete, true, "the marker alone loads");
  services.pop()?.stop();
  changes = (after) => ok(after < 3 ? page([changeOf(ID_A, 3, null)], 3) : page([], after));
  const s = await run();
  assert.equal(s.view().incomplete, false);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 3 });
});

test("a completed full resync that no longer lists the class clears the cue", async () => {
  withV1(5, [ID_A, ID_B]);
  let first = true;
  changes = (after) => {
    if (after === 5 && first) {
      first = false;
      return err(409, { error: "resync_required", cursor: 0 });
    }
    return ok(page([], after));
  };
  const s = await run();
  assert.equal(s.view().incomplete, false);
  assert.deepEqual(s.view().notUpdated, []);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 0 });
  // The class was not listed, so the full resync also removed its copy.
  assert.equal(s.list().length, 0);
});

test("an empty page does not clear the cue", async () => {
  classCache(dir).commit(ANN, 4, [ID_A]);
  const s = await run();
  assert.equal(s.view().incomplete, true);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 4, skipped: [ID_A] });
});

test("the pairing ending wipes the cue, and another account never inherits it", async () => {
  classCache(dir).commit(ANN, 4, [ID_A]);
  const s = await run();
  assert.equal(s.view().incomplete, true);
  s.forgotten();
  assert.equal(s.view().incomplete, false);
  assert.equal(existsSync(dir), false);
  s.stop();
  // Another account pairing over a cache that holds Ann's markers: wiped before any sync.
  classCache(dir).keep(ANN, ID_A, H1, V1, "2026-11-01T10:00:00+00:00");
  classCache(dir).commit(ANN, 4, [ID_B]);
  credential = credentialOf(BOB);
  const bob = await run();
  assert.equal(bob.view().incomplete, false);
  assert.deepEqual(bob.list(), []);
  assert.equal(existsSync(join(dir, SYNC_FILE)) && readFileSync(join(dir, SYNC_FILE), "utf8").includes(ID_B), false);
});

test("a crash before the cursor write leaves no marker on disk, and the next sync finds the class again", async () => {
  withV1(1);
  aV2Page();
  classes.set(ID_A, REJECTED);
  // The write of the cursor fails (a crash at that point: nothing of it reaches the disk).
  const real = classCache(dir);
  const crashing: ClassCache = { ...real, commit: () => { throw new Error("stopped before the write"); } };
  const crashed = await run(crashing);
  crashed.stop();
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 1 });
  asked = [];
  const again = await run();
  assert.ok(asked.some((p) => p.includes(`/classes/${ID_A}`)), "the same page is fetched again");
  assert.deepEqual(again.view().notUpdated, [ID_A]);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 2, skipped: [ID_A] });
});

test("a crash after a verified copy was kept but before the cursor: the next sync clears the marker in that page's commit", async () => {
  withV1(1, [ID_A]);
  // The verified v2 reached the disk; the cursor and the marker did not move.
  classCache(dir).keep(ANN, ID_A, H2, V2, "2026-11-02T10:00:00+00:00");
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 1, skipped: [ID_A] });
  aV2Page();
  const s = await run();
  assert.ok(!asked.some((p) => p.includes("/classes/")), "held at the same hash: nothing is fetched");
  assert.deepEqual(s.view().notUpdated, []);
  assert.deepEqual(onDisk(), { v: 1, account: ANN, cursor: 2 });
  assert.deepEqual(s.list().map((r) => [r.hash, r.notUpdated]), [[H2, false]]);
});

test("a marker file that is malformed keeps the cache and the pairing", async () => {
  withV1(1);
  const file = join(dir, SYNC_FILE);
  writeFileSync(file, JSON.stringify({ v: 1, account: ANN, cursor: 1, skipped: { not: "a list" } }));
  const s = await run();
  assert.equal(s.view().status, "synced");
  assert.equal(s.list().length, 1);
  assert.equal(s.view().incomplete, false);
  assert.equal(existsSync(join(dir, CLASSES_DIR, `${ID_A}.json`)), true);
});
