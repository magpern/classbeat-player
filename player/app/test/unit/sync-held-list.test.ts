// The list of held classes in the cursor file (main/sync/sync-file.ts, main/sync/cache.ts): written with
// the cursor, bounded, read back entry by entry, and never wrong about a class when the app stops
// between a class file and the cursor file. Temporary folders; no network.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { deleteInside } from "../../src/main/safe-delete.ts";
import { classCache, CLASSES_DIR, MAX_SKIPPED, SYNC_FILE, WIPE_FILE } from "../../src/main/sync/cache.ts";
import type { ClassCache } from "../../src/main/sync/cache.ts";
import { MAX_SYNC_FILE_BYTES, MAX_WITH_HELD_BYTES, parseSyncFile, syncFileText } from "../../src/main/sync/sync-file.ts";
import { document, ID_A, ID_B, STAMP } from "./sync-fixtures.ts";

const ACCOUNT = "c".repeat(64);
const V1 = document("One");
const V2 = document("Two");
const [H1, H2] = [contentHash(V1), contentHash(V2)];
let dir: string;
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "cbp-held-")), "class-cache");
  const cache = classCache(dir);
  cache.keep(ACCOUNT, ID_A, H1, V1, STAMP);
  cache.keep(ACCOUNT, ID_B, H1, V1, STAMP);
  cache.commit(ACCOUNT, 5, [], new Map(), new Map([[ID_A, H1], [ID_B, H1]]));
});
afterEach(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

const file = (id: string): string => join(dir, CLASSES_DIR, `${id}.json`);
const text = (): string => readFileSync(join(dir, SYNC_FILE), "utf8");
const listed = (): unknown => (JSON.parse(text()) as { held?: unknown }).held;
/** What the next start finds: the classes held, and the damaged ones. */
const next = (): unknown => {
  const { held, damaged, cursor } = classCache(dir).load();
  assert.equal(cursor, 5);
  return [Object.fromEntries(held), [...damaged]];
};
/** The cache of an app that has started, and in which nothing of this class can be deleted: with a leftover temporary file, its next write stops before it begins. */
function stopping(id: string): ClassCache {
  const cache = classCache(dir, (from, path) => {
    if (path.startsWith(file(id))) throw new Error("stopped");
    deleteInside(from, path);
  });
  cache.load();
  writeFileSync(`${file(id)}.tmp`, "");
  return cache;
}

test("the app stops around a class file's change: the class is held as its file is, and never damaged", () => {
  // Before the file, after the list.
  assert.throws(() => stopping(ID_A).keep(ACCOUNT, ID_A, H2, V2, STAMP));
  assert.deepEqual([listed(), next()], [{ [ID_B]: H1 }, [{ [ID_A]: H1, [ID_B]: H1 }, []]]);
  // After the file, before the cursor.
  const cache = classCache(dir);
  cache.load();
  cache.keep(ACCOUNT, ID_A, H2, V2, STAMP);
  assert.deepEqual(next(), [{ [ID_A]: H2, [ID_B]: H1 }, []]);
  cache.commit(ACCOUNT, 5, [], new Map(), new Map([[ID_A, H2], [ID_B, H1]]));
  assert.deepEqual(next(), [{ [ID_A]: H2, [ID_B]: H1 }, []]);
  // The version that is listed is kept once more: nothing about the list changes.
  const before = text();
  cache.keep(ACCOUNT, ID_A, H2, V2, STAMP);
  assert.equal(text(), before);
});

test("the app stops around a removal: the class is held, or gone with no cue", () => {
  assert.throws(() => stopping(ID_A).remove([ID_A]));
  assert.deepEqual(next(), [{ [ID_A]: H1, [ID_B]: H1 }, []]);
  const cache = classCache(dir);
  cache.load();
  cache.remove([ID_A]);
  assert.deepEqual([existsSync(file(ID_A)), next()], [false, [{ [ID_B]: H1 }, []]]);
});

test("the app stops around the new copy of a damaged class: damaged until it is there, also with no file left", () => {
  for (const [value, harm] of [[null, () => rmSync(file(ID_A), { force: true })], [H1, () => writeFileSync(file(ID_A), "[]")], [H1, () => rmSync(file(ID_A))]] as const) {
    harm();
    classCache(dir).commit(ACCOUNT, 5, [], new Map(), new Map([[ID_A, value], [ID_B, H1]]));
    assert.throws(() => stopping(ID_A).keep(ACCOUNT, ID_A, H2, V2, null));
    assert.deepEqual(next(), [{ [ID_B]: H1 }, [ID_A]]);
    rmSync(`${file(ID_A)}.tmp`, { force: true });
    const cache = classCache(dir);
    cache.load();
    cache.keep(ACCOUNT, ID_A, H2, V2, null);
    assert.deepEqual([listed(), next()], [{ [ID_A]: H2, [ID_B]: H1 }, [{ [ID_A]: H2, [ID_B]: H1 }, []]]);
  }
});

test("a removal goes on when the list cannot be written, and a class is not kept then", () => {
  const cache = classCache(dir, (from, path) => {
    if (path.includes(SYNC_FILE)) throw new Error("no room");
    deleteInside(from, path);
  });
  cache.load();
  writeFileSync(join(dir, `${SYNC_FILE}.tmp`), "");
  assert.throws(() => cache.keep(ACCOUNT, ID_B, H2, V2, STAMP));
  cache.remove([ID_A]);
  assert.equal(existsSync(file(ID_A)), false);
  // Asked for once more: the server says again that it is gone.
  assert.deepEqual(next(), [{ [ID_B]: H1 }, [ID_A]]);
});

test("once a wipe is asked, no class file's change brings the cursor file back", () => {
  const cache = classCache(dir);
  cache.load();
  cache.mark();
  rmSync(join(dir, SYNC_FILE));
  cache.remove([ID_A]);
  assert.throws(() => cache.keep(ACCOUNT, ID_B, H2, V2, STAMP));
  cache.date(ACCOUNT, ID_B, H1, "2026-11-02T10:00:00+00:00");
  assert.equal(existsSync(join(dir, SYNC_FILE)), false);
});

test("a wipe that cannot be marked takes the cursor file instead, and a removal does not bring it back", () => {
  const cache = classCache(dir, (from, path) => {
    if (path.includes(WIPE_FILE)) throw new Error("no room");
    deleteInside(from, path);
  });
  cache.load();
  writeFileSync(join(dir, `${WIPE_FILE}.tmp`), "");
  cache.mark();
  cache.remove([ID_A]);
  assert.equal(existsSync(join(dir, SYNC_FILE)), false);
  assert.equal(classCache(dir).load().wipePending, true);
});

test("a date is written only to the version it is of, and changes nothing else", () => {
  const T2 = "2026-11-02T10:00:00+00:00";
  const cache = classCache(dir);
  cache.load();
  const before = readFileSync(file(ID_A), "utf8");
  cache.date(ACCOUNT, ID_A, H2, T2);
  cache.date("d".repeat(64), ID_A, H1, T2);
  assert.throws(() => cache.date(ACCOUNT, ID_A, H1, "yesterday"));
  assert.equal(readFileSync(file(ID_A), "utf8"), before);
  cache.date(ACCOUNT, ID_A, H1, T2);
  assert.deepEqual(cache.read(ID_A), { account: ACCOUNT, hash: H1, publishedAt: T2, document: V1 });
  rmSync(file(ID_A));
  cache.date(ACCOUNT, ID_A, H1, T2);
  assert.equal(existsSync(file(ID_A)), false);
});

test("a malformed list is lost alone, and an entry that is none is dropped", () => {
  const write = (held: unknown): void => writeFileSync(join(dir, SYNC_FILE), JSON.stringify({ v: 1, account: ACCOUNT, cursor: 5, held }));
  for (const bad of ["x", 5, null, true, [ID_A], { [ID_A]: "sha256:1" }, { [ID_A]: 7 }, { "../sync": H1 }, { [ID_A.toUpperCase().replace("1", "A")]: null }]) {
    write(bad);
    assert.deepEqual(next(), [{ [ID_A]: H1, [ID_B]: H1 }, []], JSON.stringify(bad));
  }
  write({ [ID_A]: H2, "../sync": H1, [ID_B]: {} });
  assert.deepEqual(next(), [{ [ID_B]: H1 }, [ID_A]]);
});

const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);

test("a very large library: the list is bounded, keeps the damaged ones first, and is the same each time", () => {
  const ids = many(20_000);
  const last = ids.at(-1) as string;
  const held = new Map<string, string | null>([...ids.map((id) => [id, H1] as const), [last, null]]);
  const { text: written, file: kept } = syncFileText({ account: ACCOUNT, cursor: 5, skipped: [], again: new Map(), held });
  assert.ok(written.length <= MAX_WITH_HELD_BYTES && written.length > MAX_WITH_HELD_BYTES - 200);
  assert.ok(kept.held.size > 9_000 && kept.held.has(last));
  assert.deepEqual([...kept.held.keys()].slice(1), ids.slice(0, kept.held.size - 1));
  assert.deepEqual(parseSyncFile(JSON.parse(written)), kept);
  assert.equal(syncFileText({ ...kept, held: new Map([...held].reverse()) }).text, written);
});

test("with as many markers as there can be, they stay whole and the list gives way", () => {
  const ids = many(MAX_SKIPPED);
  classCache(dir).commit(ACCOUNT, 5, ids, new Map(ids.map((id) => [id, STAMP])), new Map([[ID_A, H1]]));
  assert.ok(statSync(join(dir, SYNC_FILE)).size < MAX_SYNC_FILE_BYTES);
  const { skipped, again, held } = classCache(dir).load();
  assert.deepEqual([skipped.size, again?.size, held.size, listed()], [MAX_SKIPPED, MAX_SKIPPED, 2, undefined]);
});
