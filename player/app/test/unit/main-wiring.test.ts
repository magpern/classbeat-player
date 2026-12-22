// main.ts needs Electron, so its wiring is asserted on the source (comments removed): the class
// clock's end and a dropped class file both end the pin through the list controller's release.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { forbids, type Mutation, mutationGaps, oldView, slashCode } from "./rule-sources.ts";

const raw = readFileSync(new URL("../../src/main/main.ts", import.meta.url), "utf8");
const main = slashCode(raw);
// The one negative check reads a second view too (rule-sources.ts, issue #861): the file with only
// its real comments out, so a "//" in a string hides no call from it.
const startsRemote = forbids(/\b(remote|roomRemote|phoneRemote)\??\.start\(/, slashCode);

test("the class ending releases the list's pin and snapshot", () => {
  assert.match(main, /controller\.onEnded\(\s*\(\)\s*=>\s*list\?\.release\(\)\s*\)/);
});

test("a class file dropped on the presenter releases the pin", () => {
  assert.match(main, /registerIpc\(controller, trusted, paired, \(\)\s*=>\s*list\?\.release\(\)\)/);
});

test("Open a class file releases the pin", () => {
  assert.match(main, /release:\s*\(\)\s*=>\s*l\.release\(\)/);
});

test("the list's account key is the credential's, not the pairing email", () => {
  assert.match(main, /const accountNow = \(\): string \| null => credentialOf\(paired\)\?\.account \?\? null;/);
  assert.match(main, /createListController\(\{[^}]*account: accountNow,/);
});

// Whose the open class is (core/class-owner.ts): said where it is opened, and asked wherever something of the paired account's is used for it.
test("a class from the list is its account's, a file is nobody's, and both players use the account only for a class that may", () => {
  assert.match(main, /createListController\(\{[^\n]*open: \(name, text, owner\) => controller\.open\(name, text, owner\)/);
  assert.match(main, /openClassFile\(\{[^}]*open: \(name, text\) => controller\.open\(name, text, null\)/);
  assert.equal(main.match(/controller\.open\(/g)?.length, 2);
  assert.match(slashCode(readFileSync(new URL("../../src/main/ipc-handlers.ts", import.meta.url), "utf8")), /controller\.open\(file\.name, file\.text, null\)/);
  assert.match(main, /createLocalPlayer\(\{[^\n]*account: accountForClass\(controller, accountNow\)/);
  const playback = slashCode(readFileSync(new URL("../../src/main/mix/playback-setup.ts", import.meta.url), "utf8"));
  assert.match(playback, /createMixPlayer\(\{[^}]*account: accountForClass\(controller, mix\.account\)/);
});

test("a class that closes with its account goes as End class does, and a class list already shown stays", () => {
  assert.match(main, /function classClosed\(\): void \{\s*if \(!onListPage\(\)\) return endClass\(\);\s*list\?\.release\(\);\s*room\.close\(\);\s*\}/);
});

test("the music files index is wiped by every wipe of the class cache, from the cache's own hook (#920)", () => {
  assert.match(main, /const musicFiles = setupMusicFiles\(\{[^\n]*\}\);\s*(?:\/\/[^\n]*\n\s*)*sync = setupSync\(paired, \(\) => musicFiles\.wipe\(\)\);/);
  const setup = slashCode(readFileSync(new URL("../../src/main/sync/setup.ts", import.meta.url), "utf8"));
  assert.match(setup, /createSyncService\(\{[^}]*\bonWipe,\s*\}\)/);
  const music = slashCode(readFileSync(new URL("../../src/main/music-files/setup.ts", import.meta.url), "utf8"));
  assert.doesNotMatch(music, /\bwatch\(|forgotten|\.wipe\(/, "no second trigger list that could drift from the cache's");
});

test("the room window opens with every class that opens, and is sent every snapshot", () => {
  assert.match(main, /controller\.onOpened\(\(\)\s*=>\s*room\.open\(\)\)/);
  assert.match(main, /controller\.watch\(\(s\)\s*=>\s*room\.send\(s\)\)/);
  assert.match(main, /registerRoomHandlers\(ipcMain,\s*\(\)\s*=>\s*room\.trusted\(\),\s*controller,\s*\{ endClass, remote, mixReport: \(r\) => player\.report\(r\), localReport: \(r\) => local\.report\(r\) \}\)/);
});

// #1103: a report's age is the shell's clock less the room's `Date.now()` stamp, so both players must read that clock.
test("both players' clock is the system clock the room stamps its reports with, not a monotonic one", () => {
  assert.match(main, /const local = createLocalPlayer\(\{[^\n]*\bnow: \(\) => Date\.now\(\) \}\);/);
  const playback = slashCode(readFileSync(new URL("../../src/main/mix/playback-setup.ts", import.meta.url), "utf8"));
  assert.match(playback, /createMixPlayer\(\{[^}]*\n {4}now: \(\) => Date\.now\(\),\n[^}]*\}\);/);
  for (const [file, mount] of [["room-mix.ts", "mountMix"], ["room-local.ts", "mountLocal"]] as const) {
    const src = slashCode(readFileSync(new URL(`../../src/renderer/${file}`, import.meta.url), "utf8"));
    assert.match(src, new RegExp(`export function ${mount}\\([^\\n]*, clock: \\(\\) => number = Date\\.now\\): \\w+ \\{`), file);
  }
  const room = slashCode(readFileSync(new URL("../../src/renderer/room.ts", import.meta.url), "utf8"));
  assert.match(room, /mountMix\(mixElement, \(seq, positionMs, playing, failed, durationMs, sentAt\) => void api\.mixReport\(seq, positionMs, playing, failed, durationMs, sentAt\)\);/, "the room keeps the default clock");
  assert.match(room, /mountLocal\(\[localA, localB\], \(seq, slot, positionMs, playing, failed, durationMs, sentAt\) => void api\.localReport\(seq, slot, positionMs, playing, failed, durationMs, sentAt\)\);/, "the room keeps the default clock");
});

test("local playback (#921): the room's two <audio> get the snapshot first, and plays end with the window, the account and the scheme's own checks", () => {
  // The local player reads each snapshot before the room is sent it, so its cue is current.
  assert.match(main, /controller\.watch\(\(s\) => local\.snapshot\(s\)\);\s*controller\.watch\(\(s\) => room\.send\(s\)\);/);
  // The filter admits a local play only from its own window while live; the handler serves only a live play from the account's index.
  assert.match(main, /hardenSession\(APP_DIR_URL, \[PRESENTER_PRELOAD, ROOM_PRELOAD\], \(id, wc\) => plays\.liveFrom\(id, wc\) !== null, \(id, wc\) => localPlays\.liveFrom\(id, wc\) !== null\);/);
  assert.match(main, /handleLocalScheme\(\(req\) => answerLocalRequest\(req, \{ live: \(id\) => localPlays\.live\(id\), indexed: \(a, sha\) => musicFiles\.indexed\(a, sha\), onFault: \(id\) => localPlayer\?\.fault\(id\) \}\)\);/);
  assert.match(main, /check: \(doc\) => musicFiles\.checkOpen\(doc\)/, "the files are checked before anything plays");
  // The room window closing ends its plays, with or without the player.
  assert.match(main, /if \(localPlayer === null\) localPlays\.endFor\(id\);\s*else localPlayer\.roomClosed\(id\);/);
  // Sign-out or another pairing ends the account's plays.
  assert.match(main, /watchClassAccount\(\{ pairing: paired, controller, account: accountNow, localPlays, closed: classClosed \}\);/);
  assert.match(slashCode(readFileSync(new URL("../../src/main/class-account.ts", import.meta.url), "utf8")), /d\.pairing\.watch\(\(\) => \{\s*const next = d\.account\(\);\s*if \(before !== null && before !== next\) d\.localPlays\.endAccount\(before\);\s*before = next;/);
  assert.match(main, /^registerSchemes\(\);$/m);
  assert.doesNotMatch(main, /registerMixScheme/);
});

test("the room window closes with the class: on the class list unpinned, at the end on the list, with the presenter", () => {
  assert.match(main, /function showList\(\): void \{\s*showPage\(LIST_FILE\);\s*if \(roomCloses\(true, pinned\(\)\)\) room\.close\(\);/);
  assert.match(main, /controller\.onEnded\(\(\) => \{\s*if \(roomCloses\(onListPage\(\), pinned\(\)\)\) room\.close\(\);/);
  assert.match(main, /presenter\.on\("closed", \(\) => \{\s*presenter = null;\s*room\.close\(\);/);
});

test("File > Show the room screen opens the room window again while the class is open", () => {
  assert.match(main, /function showRoom\(\): void \{\s*if \(roomMayOpen\(controller\.snapshot\(\)\.doc !== null, onListPage\(\), pinned\(\)\)\) room\.open\(\);\s*\}/);
  assert.match(main, /installMenu\(\{[^}]*\bshowRoom\b[^}]*\}\)/);
});

// #159 review: the keep-awake release on the presenter closing and on quit had no test.
test("the display-sleep blocker follows every snapshot and is released with the presenter and on quit", () => {
  assert.match(main, /controller\.watch\(\(s\)\s*=>\s*keepAwake\.update\(s\.view\)\)/);
  assert.match(main, /presenter\.on\("closed", \(\) => \{[^}]*\bkeepAwake\.release\(\);[^}]*\}\);/);
  assert.match(main, /app\.on\("will-quit", \(\) => keepAwake\.release\(\)\);/);
  assert.match(main, /const keepAwake = createKeepAwake\(electronBlocker\);/);
});

test("End class from the room window ends the phone remote and the pin, and the class list comes back", () => {
  assert.match(main, /function endClass\(\): void \{\s*remote\.stop\(\);\s*list\?\.release\(\);\s*showList\(\);\s*\}/);
  assert.match(main, /remote\.watch\(\(v\)\s*=>\s*room\.sendRemote\(v\)\)/);
});

// #202: the room window's slot is joined to the live client, and only the room's button starts it.
test("the room's phone-remote slot is the live client's, refreshed with every snapshot and pairing change", () => {
  assert.match(main, /let remote: RoomRemote = NO_REMOTE;/);
  assert.match(main, /phoneRemote = setupLive\(controller, paired\);\s*const roomRemote = liveRoomRemote\(phoneRemote\);\s*remote = roomRemote;/);
  assert.match(main, /controller\.watch\(\(\) => roomRemote\.refresh\(\)\);/);
  assert.match(main, /paired\.watch\(\(\) => roomRemote\.refresh\(\)\);/);
  // The room's slot is wired before its handlers, so room:remote-start reaches the live client.
  assert.ok(main.indexOf("remote = roomRemote;") < main.indexOf("registerRoomHandlers("));
  // Nothing in the shell starts the phone remote: only the room's handler and the presenter's do.
  assert.ok(!startsRemote("main.ts", raw));
});

test('the check that nothing starts the phone remote catches a call a "//" in a string hides (issue #861)', () => {
  const A = 'import { app, BrowserWindow, ipcMain } from "electron";';
  const table: readonly Mutation[] = [["start", "main.ts", A, `${A} const s = "//"; void phoneRemote?.start();`, true]];
  assert.deepEqual(mutationGaps(table, new Map([["start", startsRemote]]), () => raw, oldView(slashCode)), []);
});
