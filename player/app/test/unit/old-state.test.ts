// What an older version kept under a key made from the email (#1136) is deleted once and never read:
// the class cache, the music files index, and the Swedebeat token, key and mixes. Only the player's
// own files go. After it a local class shows its ordinary "Find music files" state, and choosing the
// folder once finds everything again. Real temporary folders; no network, no real account.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import { filesLineOf, filesPlateOf, rowFilesOf } from "../../src/core/list/files-screen.ts";
import { UnavailableMixSource } from "../../src/core/mix/unavailable-source.ts";
import type { FilesView } from "../../src/core/music-files/files-view.ts";
import { createMixService } from "../../src/main/mix/service.ts";
import { keychainVault } from "../../src/main/mix/vault.ts";
import { createFilesState } from "../../src/main/music-files/files-state.ts";
import { INDEX_DIR, indexStore } from "../../src/main/music-files/index-store.ts";
import { classCache } from "../../src/main/sync/cache.ts";
import { accountKey } from "../../src/main/sync/link.ts";
import { OLD_DIRS, removeOldState } from "../../src/main/sync/old-state.ts";
import { slashCode } from "./rule-sources.ts";
import { bytes, CLASS_ID, localClass, musicRig, sha } from "./music-files-fakes.ts";
import type { Rig } from "./music-files-fakes.ts";
import { ANN_ID, ORIGIN } from "./pairing-tokens.ts";
import { document, ID_A, STAMP } from "./sync-fixtures.ts";

/** The key an older version made: from the email. */
const OLD_KEY = createHash("sha256").update(`${ORIGIN}\nann@example.test`, "utf8").digest("hex");
const SONGS = [bytes("a", 4000), bytes("b", 5000)];

let r: Rig;
beforeEach(() => {
  r = musicRig();
});
afterEach(() => r.done());

const oldCache = (): string => join(r.data, "class-cache");
const oldIndex = (): string => join(r.data, "music-index");
/** The disk as an older version left it: Ann's class, her cursor and markers, and her music files index. */
function oldDisk(): void {
  const doc = document("Ann's class");
  const cache = classCache(oldCache());
  cache.keep(OLD_KEY, ID_A, contentHash(doc), doc, STAMP);
  cache.commit(OLD_KEY, 3, [ID_A]);
  const files = new Map(SONGS.map((b, i) => [sha(b), { path: r.put(`sub/${i}.mp3`, b), size: b.length, mtimeMs: 1 }]));
  assert.ok(indexStore(oldIndex()).save(OLD_KEY, { folders: [r.music], files }));
}
const musicFiles = (): Buffer[] => SONGS.map((_, i) => readFileSync(join(r.music, `sub/${i}.mp3`)));

test("the old class cache and music files index are deleted, and nothing else: no music file, no folder, no other state", () => {
  oldDisk();
  for (const name of ["device-pairing.bin", "update-settings.json"]) writeFileSync(join(r.data, name), name);
  mkdirSync(join(r.data, INDEX_DIR));
  // A link to the instructor's music, planted in the player's own folder: the link goes, not what it names.
  if (process.platform !== "win32") symlinkSync(r.music, join(oldIndex(), "link"));
  removeOldState(r.data);
  assert.deepEqual(readdirSync(r.data).sort(), ["device-pairing.bin", INDEX_DIR, "update-settings.json"].sort());
  assert.deepEqual(musicFiles(), SONGS);
  removeOldState(r.data);
  assert.deepEqual(musicFiles(), SONGS, "a start with nothing old changes nothing");
});

test("a deletion that fails, or a stop part-way, leaves nothing that is read, and the next start finishes it", () => {
  oldDisk();
  const tried: string[] = [];
  removeOldState(r.data, (p) => {
    tried.push(p);
    // Cut short: the classes are gone, the cursor is not.
    if (p === oldCache()) rmSync(join(p, "classes"), { recursive: true });
    throw new Error("EBUSY");
  });
  assert.deepEqual(tried, OLD_DIRS.map((n) => join(r.data, n)), "one that fails does not stop the other");
  assert.ok(existsSync(oldCache()) && existsSync(oldIndex()));
  removeOldState(r.data);
  assert.deepEqual(readdirSync(r.data), []);
});

test("the setup deletes the old folders before sync starts, and this version uses neither of their names", () => {
  const setup = slashCode(readFileSync(new URL("../../src/main/sync/setup.ts", import.meta.url), "utf8"));
  assert.match(setup, /removeOldState\(app\.getPath\("userData"\)\);\s*const sync = createSyncService\(/);
  assert.match(setup, /identify: \(\) => pairing\.identify\(\)/);
  const dir = /CACHE_DIR = "([^"]+)"/.exec(setup)?.[1];
  assert.ok(dir !== undefined && !OLD_DIRS.includes(dir) && !OLD_DIRS.includes(INDEX_DIR));
  const mix = slashCode(readFileSync(new URL("../../src/main/mix/setup.ts", import.meta.url), "utf8"));
  assert.match(mix, /if \(change === "forgotten" \|\| change === "replaced"\) void s\.forgotten\(\);/);
});

test("after it a local class shows \"Find music files\", no error, and choosing the folder once finds everything again", async () => {
  oldDisk();
  removeOldState(r.data);
  r.account = accountKey(ORIGIN, ANN_ID);
  r.doc = localClass(SONGS);
  const state = createFilesState({ music: r.service, document: () => r.doc, now: () => 0 });
  const row = { id: CLASS_ID, hash: "h", title: "Local", lengthMs: 1, sport: "cycling", source: "local", songs: 2, updated: null, playing: false, newer: false, notUpdated: false } as const;
  const view = (): FilesView => state.view([row])[0]!;
  const settled = async (): Promise<FilesView> => {
    for (let i = 0; i < 200 && view().phase !== "idle"; i++) await new Promise((f) => setTimeout(f, 5));
    return view();
  };
  const before = await settled();
  const line = filesLineOf(before);
  assert.deepEqual([line.text, line.find?.label, line.startHeld], ["All 2 music files are missing", "Find music files", false]);
  assert.deepEqual([rowFilesOf(before).text, filesPlateOf(before)], ["2 files missing", null]);
  assert.equal(r.dialogs, 0);
  await state.find(CLASS_ID);
  const after = await settled();
  assert.equal(filesLineOf(after).text, "All 2 music files are found");
  assert.equal(r.dialogs, 1);
  assert.deepEqual(readdirSync(r.indexDir), [`${accountKey(ORIGIN, ANN_ID)}.json`]);
  assert.deepEqual(musicFiles(), SONGS);
});

for (const [name, current] of [["not known yet", null], ["known", accountKey(ORIGIN, ANN_ID)]] as const) {
  test(`the Swedebeat token, key and mixes under the old key go at the start, with the account ${name}`, () => {
    const safe = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "gnome_libsecret", encryptString: (t: string) => Buffer.from(t, "utf8"), decryptString: (b: Buffer) => b.toString("utf8") };
    const vault = keychainVault(safe, r.data, process.platform);
    vault.saveToken(OLD_KEY, "t");
    vault.createKey(OLD_KEY);
    mkdirSync(join(r.data, "mixes", OLD_KEY), { recursive: true });
    writeFileSync(join(r.data, "mixes", OLD_KEY, "x.mix"), "x");
    const service = createMixService({ source: new UnavailableMixSource(), vault, account: () => current });
    service.sweep();
    assert.deepEqual(vault.accounts(), []);
    assert.deepEqual(readdirSync(r.data), ["mixes"]);
  });
}
