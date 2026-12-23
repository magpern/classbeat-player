// The skip markers in the cache file (main/sync/cache.ts): ids only, in the cursor's own file,
// belonging to its account; a file from an older version has none and loads; a malformed field loses
// the markers and nothing else.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { classCache, CLASSES_DIR, MAX_SKIPPED, SYNC_FILE } from "../../src/main/sync/cache.ts";
import { document, ID_A, ID_B, STAMP } from "./sync-fixtures.ts";

const ACCOUNT = "c".repeat(64);
let dir: string;
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "cbp-cache-skipped-")), "class-cache");
});
afterEach(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

const keepA = (): string => {
  const doc = document("A");
  classCache(dir).keep(ACCOUNT, ID_A, contentHash(doc), doc, STAMP);
  return contentHash(doc);
};
const rewrite = (meta: unknown): void => writeFileSync(join(dir, SYNC_FILE), JSON.stringify(meta));

test("markers are written with the cursor, as ids only, and load back with it", () => {
  const hash = keepA();
  classCache(dir).commit(ACCOUNT, 7, [ID_B, ID_A]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, SYNC_FILE), "utf8")), { v: 1, account: ACCOUNT, cursor: 7, skipped: [ID_A, ID_B] });
  assert.deepEqual(classCache(dir).load(), { account: ACCOUNT, cursor: 7, held: new Map([[ID_A, hash]]), published: new Map([[ID_A, STAMP]]), skipped: new Set([ID_A, ID_B]), damaged: new Set(), wipePending: false });
  // A marker for a class with no file is a marker only: no class file appears for it.
  assert.equal(existsSync(join(dir, CLASSES_DIR, `${ID_B}.json`)), false);
});

test("a commit with no markers writes the file an older version wrote, and a later commit replaces the markers", () => {
  keepA();
  const cache = classCache(dir);
  cache.commit(ACCOUNT, 1, [ID_B]);
  cache.commit(ACCOUNT, 2);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, SYNC_FILE), "utf8")), { v: 1, account: ACCOUNT, cursor: 2 });
  assert.deepEqual([...classCache(dir).load().skipped], []);
});

test("a cache file written by an older version, with no markers in it, still loads", () => {
  const hash = keepA();
  rewrite({ v: 1, account: ACCOUNT, cursor: 4 });
  assert.deepEqual(classCache(dir).load(), { account: ACCOUNT, cursor: 4, held: new Map([[ID_A, hash]]), published: new Map([[ID_A, STAMP]]), skipped: new Set(), damaged: new Set(), wipePending: false });
});

test("a malformed marker field loses the markers and neither the cache nor the account", () => {
  const hash = keepA();
  for (const bad of ["x", 5, { a: 1 }, null, true, [1, {}, null]]) {
    rewrite({ v: 1, account: ACCOUNT, cursor: 4, skipped: bad });
    assert.deepEqual(classCache(dir).load(), { account: ACCOUNT, cursor: 4, held: new Map([[ID_A, hash]]), published: new Map([[ID_A, STAMP]]), skipped: new Set(), damaged: new Set(), wipePending: false }, JSON.stringify(bad));
  }
  // One bad entry among good ones: the good ones stay, nothing that is not a class id is kept.
  rewrite({ v: 1, account: ACCOUNT, cursor: 4, skipped: [ID_B, "../../etc/passwd", 7, ID_B, "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"] });
  assert.deepEqual([...classCache(dir).load().skipped], [ID_B]);
});

test("markers of a file that does not name an account are not loaded", () => {
  keepA();
  rewrite({ v: 1, account: "not a key", cursor: 4, skipped: [ID_B] });
  const loaded = classCache(dir).load();
  assert.equal(loaded.skipped.size, 0);
  assert.equal(loaded.wipePending, true, "classes with no cursor of their account are wiped, as before");
});

test("the markers are bounded, and a full file still reads back", () => {
  keepA();
  const many = Array.from({ length: MAX_SKIPPED + 50 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  classCache(dir).commit(ACCOUNT, 9, many);
  const loaded = classCache(dir).load();
  assert.equal(loaded.account, ACCOUNT);
  assert.equal(loaded.skipped.size, MAX_SKIPPED);
});

test("the wipe takes the markers with the cursor", () => {
  keepA();
  const cache = classCache(dir);
  cache.commit(ACCOUNT, 3, [ID_B]);
  cache.wipe();
  assert.equal(existsSync(dir), false);
  assert.equal(classCache(dir).load().skipped.size, 0);
});
