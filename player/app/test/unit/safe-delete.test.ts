// The one recursive deletion (main/safe-delete.ts) and every place that uses it: a link goes itself
// and what it names stays, inside the deleted folder and in its place. On Windows the link is a
// directory junction, which needs no right of its own. Real temporary folders; nothing else.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { accountFolder, removeStray } from "../../src/main/mix/cache-files.ts";
import { testMixVault } from "../../src/main/mix/test-mix.ts";
import { keychainVault } from "../../src/main/mix/vault.ts";
import { indexStore } from "../../src/main/music-files/index-store.ts";
import { deleteInside, deleteLooking, linkAt, SYSTEM } from "../../src/main/safe-delete.ts";
import type { Look } from "../../src/main/safe-delete.ts";
import { classCache, CLASSES_DIR } from "../../src/main/sync/cache.ts";
import { OLD_DIRS, removeOldState } from "../../src/main/sync/old-state.ts";
import { ACCT, fakeSafe } from "./mix-fakes.ts";
import { filesIn, sourceGaps } from "./safe-delete-rule.ts";

let base: string;
let data: string;
let outside: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "cbp-safe-delete-"));
  data = join(base, "data");
  outside = join(base, "outside");
  mkdirSync(data);
  mkdirSync(join(outside, "sub"), { recursive: true });
  for (const f of ["song.mp3", "sub/song.mp3"]) writeFileSync(join(outside, f), "music");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

/** A link to the folder outside, at `path`. */
const link = (path: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(outside, path, process.platform === "win32" ? "junction" : "dir");
  assert.equal(readFileSync(join(path, "song.mp3"), "utf8"), "music", "the link works");
};
const intact = (): void => {
  for (const f of ["song.mp3", "sub/song.mp3"]) assert.equal(readFileSync(join(outside, f), "utf8"), "music", `${f} outside stays`);
};
const nothingAt = (path: string): void => assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined, `${path} is gone`);

test("a tree goes whole, files and folders, and one that is not there is not an error", () => {
  mkdirSync(join(data, "a", "b", "c"), { recursive: true });
  for (const f of ["a/1", "a/b/2", "a/b/c/3", "keep"]) writeFileSync(join(data, f), f);
  deleteInside(data, join(data, "a"));
  nothingAt(join(data, "a"));
  deleteInside(data, join(data, "a"));
  deleteInside(data, join(data, "a", "b"));
  deleteInside(join(base, "none"), join(base, "none", "x"));
  assert.ok(existsSync(join(data, "keep")));
  deleteInside(data, join(data, "keep"));
  nothingAt(join(data, "keep"));
});

test("a path that is not inside the folder is refused and nothing is deleted", () => {
  mkdirSync(join(base, "data-2"));
  for (const p of [data, base, join(data, ".."), outside, join(data, "..", "outside", "sub"), join(base, "data-2")]) assert.throws(() => deleteInside(data, p), /not inside/, p);
  assert.ok(existsSync(data) && existsSync(join(base, "data-2")));
  intact();
  // Inside by its text only: a folder on the way is a link.
  link(join(data, "way"));
  assert.throws(() => deleteInside(data, join(data, "way", "sub")), /not inside/);
  intact();
  // A name that only starts with two dots is inside.
  writeFileSync(join(data, "..x"), "x");
  deleteInside(data, join(data, "..x"));
  nothingAt(join(data, "..x"));
});

test("the folder it is given may itself be reached through a link", () => {
  const there = join(base, "there");
  symlinkSync(data, there, process.platform === "win32" ? "junction" : "dir");
  mkdirSync(join(data, "a"));
  writeFileSync(join(data, "a", "1"), "1");
  deleteInside(there, join(there, "a"));
  nothingAt(join(data, "a"));
  assert.ok(existsSync(data));
});

/** The system, but for `path`: on another disk, or a link that `lstat` answers for as if it were a folder. */
const looking = (over: Partial<Look>): Look => ({ ...SYSTEM, ...over });
const elsewhereDisk = (path: string): Look => looking({ stat: (p) => (p === path ? Object.assign(SYSTEM.stat(p), { dev: SYSTEM.stat(p).dev + 1n }) : SYSTEM.stat(p)) });

for (const [what, look] of [
  ["another disk's folder", elsewhereDisk],
  ["a link that looks like a folder", (path: string) => looking({ linksHide: true, real: (p) => (p === path ? outside : SYSTEM.real(p)) })],
  ["a link that looks like a folder, to the one beside it", (path: string) => looking({ linksHide: true, real: (p) => (p === path ? `${p}-2` : SYSTEM.real(p)) })],
  ["a folder that cannot be asked where it is", (path: string) => looking({ linksHide: true, real: (p) => (p === path ? assert.fail("no answer") : SYSTEM.real(p)) })],
] as const) {
  test(`${what} is not entered: not in the tree, not as the tree, not on the way`, () => {
    const inner = join(data, "a", "inner");
    const fill = (): void => {
      mkdirSync(inner, { recursive: true });
      writeFileSync(join(inner, "file"), "x");
      writeFileSync(join(data, "a", "z"), "x");
    };
    fill();
    // The folder is a plain one here, so taking only itself is refused: it is not empty.
    assert.throws(() => deleteLooking(look(inner), data, join(data, "a")));
    assert.throws(() => deleteLooking(look(inner), data, inner));
    assert.throws(() => deleteLooking(look(inner), data, join(inner, "file")), /not inside/);
    assert.equal(readFileSync(join(inner, "file"), "utf8"), "x");
    assert.deepEqual([linkAt(join(data, "a"), inner, look(inner)), linkAt(join(data, "a"), inner), linkAt(data, join(data, "none"), look(inner))], [true, false, false]);
    // Empty, as a link is to the call that removes it, it goes.
    rmSync(join(inner, "file"));
    deleteLooking(look(inner), data, join(data, "a"));
    nothingAt(join(data, "a"));
    // The same tree with nothing of the kind in it goes whole.
    fill();
    deleteLooking(looking({ linksHide: true }), data, join(data, "a"));
    nothingAt(join(data, "a"));
  });
}

test("what cannot be looked at is taken only as a link or an empty folder is, and stays when it is neither", () => {
  const inner = join(data, "a", "inner");
  mkdirSync(inner, { recursive: true });
  writeFileSync(join(inner, "file"), "x");
  for (const code of ["ENOENT", "UNKNOWN"]) {
    const look = looking({ stat: (p) => (p === inner ? assert.fail(Object.assign(new Error(code), { code })) : SYSTEM.stat(p)) });
    assert.throws(() => deleteLooking(look, data, join(data, "a")));
    assert.equal(readFileSync(join(inner, "file"), "utf8"), "x");
    rmSync(join(inner, "file"));
    deleteLooking(look, data, join(data, "a"));
    nothingAt(join(data, "a"));
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(inner, "file"), "x");
  }
});

test("a junction that names its folder by the volume or by a share, not by a drive letter, goes itself (Windows)", () => {
  // Elsewhere there are no junctions; the case above stands in for it.
  if (process.platform !== "win32") return assert.equal(SYSTEM.linksHide, false);
  const drive = outside.slice(0, 2);
  const volume = execFileSync("mountvol", [`${drive}\\`, "/L"], { encoding: "utf8" }).trim();
  assert.match(volume, /^\\\\\?\\Volume\{[0-9a-f-]+\}\\$/i);
  for (const target of [`${volume}${outside.slice(3)}`, `\\\\?\\UNC\\localhost\\${drive[0]}$\\${outside.slice(3)}`]) {
    for (const at of [join(data, "a"), join(data, "a", "link")]) {
      mkdirSync(dirname(at), { recursive: true });
      symlinkSync(target, at, "junction");
      deleteInside(data, join(data, "a"));
      nothingAt(join(data, "a"));
      intact();
    }
  }
  symlinkSync(`${volume}${outside.slice(3)}`, join(data, "way"), "junction");
  assert.equal(readFileSync(join(data, "way", "song.mp3"), "utf8"), "music", "the link works");
  assert.throws(() => deleteInside(data, join(data, "way", "sub")), /not inside/);
  intact();
  classCache(join(data, "way")).wipe();
  nothingAt(join(data, "way"));
  assert.deepEqual(readdirSync(outside).sort(), ["song.mp3", "sub"], "nothing is written there either");
  intact();
});

test("a file where a folder on the way should be is refused, and stays", () => {
  writeFileSync(join(data, "file"), "x");
  assert.throws(() => deleteInside(data, join(data, "file", "x")), /not inside/);
  assert.ok(existsSync(join(data, "file")));
});

/** Each caller: the folder it deletes and how. */
const CALLERS: readonly (readonly [name: string, folder: () => string, run: () => void])[] = [
  ["the class cache's wipe", () => join(data, "cache"), () => classCache(join(data, "cache")).wipe()],
  ["the class cache's wipe, at its classes", () => join(data, "cache", CLASSES_DIR), () => classCache(join(data, "cache")).wipe()],
  ["the music files index's wipe", () => join(data, "index"), () => assert.equal(indexStore(join(data, "index")).wipe(), true)],
  ["the old class cache", () => join(data, OLD_DIRS[0]!), () => removeOldState(data)],
  ["the old music files index", () => join(data, OLD_DIRS[1]!), () => removeOldState(data)],
  ["an account's mixes", () => join(data, "mixes", ACCT), () => keychainVault(fakeSafe(), data, process.platform).removeFolder(ACCT)],
  ["an account's mixes, in the test vault", () => join(data, "mixes", ACCT), () => testMixVault(data).removeFolder(ACCT)],
  ["a stray in the mix folder", () => join(data, "mixes", ACCT, "stray"), () => removeStray(accountFolder(data, ACCT), "stray")],
];
describe("every caller deletes a link itself, never what it names", () => {
  for (const [name, folder, run] of CALLERS) {
    test(`${name}: a link in the folder's place`, () => {
      link(folder());
      run();
      nothingAt(folder());
      intact();
    });
    test(`${name}: a link inside it, and deeper`, () => {
      link(join(folder(), "link"));
      link(join(folder(), "deeper", "link"));
      writeFileSync(join(folder(), "file"), "x");
      run();
      nothingAt(folder());
      intact();
    });
  }
  test("a link on the way to the folder is refused: an account's mixes, and a stray in them", () => {
    mkdirSync(join(outside, ACCT));
    writeFileSync(join(outside, ACCT, "stray"), "x");
    link(join(data, "mixes"));
    for (const run of [() => keychainVault(fakeSafe(), data, process.platform).removeFolder(ACCT), () => testMixVault(data).removeFolder(ACCT), () => removeStray(accountFolder(data, ACCT), "stray")]) assert.throws(run, /not inside/);
    assert.equal(readFileSync(join(outside, ACCT, "stray"), "utf8"), "x");
    intact();
  });
});

test("no other source deletes a folder tree", () => {
  const files = filesIn();
  assert.ok(files.length > 100 && files.some((f) => f.path.endsWith("cache.ts")));
  assert.deepEqual(files.filter((f) => !f.path.endsWith("safe-delete.ts")).flatMap((f) => sourceGaps(f.path, f.text)), []);
});

test("the rule sees each way to do it", () => {
  const ok = 'import { rmSync } from "node:fs";\nrmSync(join(a, b(c)), { force: true });';
  assert.deepEqual(sourceGaps("x.ts", ok), []);
  for (const bad of [
    ok.replace("force: true", "recursive: true, force: true"),
    ok.replace("{ force: true }", "options"),
    `${ok}\nconst remove = rmSync;`,
    'import { rm } from "node:fs/promises";',
    'import { rmdirSync } from "node:fs";',
    'import { readFile, rm as gone } from "fs/promises";',
    'import { rmSync as gone } from "node:fs";\ngone(join(a), { recursive: true });',
    'import { readFileSync, unlinkSync as gone } from "node:fs";',
    'import { "rmdirSync" as gone } from "node:fs";',
    'import * as fs from "node:fs";',
    'import fs from "fs";',
    'import { promises } from "node:fs";',
    'const fs = require("node:fs");',
    'const fs = await import("node:fs");',
  ]) assert.notDeepEqual(sourceGaps("x.ts", bad), [], bad);
});
