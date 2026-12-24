// The application's own pages open from any install folder, and nothing else does (#1310). The checks that
// the shell asks (the IPC's senders and the request filter) are asked here, for every page and each system's
// form of a path; test/e2e/any-folder.e2e.test.ts starts the app itself in such a folder.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { BUILDS } from "../../build-config.mjs";
import { APP_FILES, isAppFile, sameFile } from "../../src/core/app-address.ts";
import { isRoomSender, pageOf } from "../../src/core/ipc-policy.ts";
import { isAllowedRequest } from "../../src/main/web-preferences.ts";
import { REPO } from "./fixtures.ts";
import { slashCode } from "./rule-sources.ts";

const APP = join(REPO, "player", "app");

/** The app's folder on each system, and its address as the browser writes it (as Chromium in Electron 44 does). */
const FOLDERS: readonly (readonly ["posix" | "windows", string, string])[] = [
  ["posix", "/opt/class player/dist", "file:///opt/class%20player/dist"],
  ["posix", "/home/åsa/日本/dist", "file:///home/%C3%A5sa/%E6%97%A5%E6%9C%AC/dist"],
  ["posix", "/opt/a~[1]^b/dist", "file:///opt/a~[1]%5Eb/dist"],
  ["posix", "/opt/100%/a%20b/p%41/dist", "file:///opt/100%25/a%2520b/p%2541/dist"],
  ["posix", "/opt/c# or f#?/it's/dist", "file:///opt/c%23%20or%20f%23%3F/it's/dist"],
  ["posix", "/opt/back\\slash/dist", "file:///opt/back%5Cslash/dist"],
  ["posix", "/Applications/e\u0301 ~[]^%#?'.app/Contents/Resources/app/dist", "file:///Applications/e%CC%81%20~[]%5E%25%23%3F'.app/Contents/Resources/app/dist"],
  ["windows", "C:\\Users\\RUNNER~1\\class player\\dist", "file:///C:/Users/RUNNER~1/class%20player/dist"],
  ["windows", "c:\\Users\\Åsa\\~[]^%#'\\100%\\p%41\\dist", "file:///C:/Users/%C3%85sa/~[]%5E%25%23'/100%25/p%2541/dist"],
  ["windows", "\\\\Server\\Class share$\\a~[1]\\dist", "file://server/Class%20share$/a~[1]/dist"],
];
const PAGES = ["presenter", "list", "room"] as const;
const FILE = { presenter: "presenter.html", list: "classlist.html", room: "room.html" } as const;
type Page = (typeof PAGES)[number];

/** As main.ts makes it. */
const folderAddress = (system: "posix" | "windows", path: string): string => `${pathToFileURL(path, { windows: system === "windows" }).href}/`;

/** Which page the IPC takes a sender at this address for, in the main window or in the room's. */
function senderAt(address: string, folder: string): Page | null {
  const from = { senderId: 7, topFrame: true, frameUrl: address };
  const main = pageOf(from, { presenterId: 7, presenterUrl: folder + FILE.presenter, listUrl: folder + FILE.list });
  return main ?? (isRoomSender(from, { roomId: 7, roomUrl: folder + FILE.room }) ? "room" : null);
}

for (const [system, path, browser] of FOLDERS) {
  test(`${system}: every page opens from ${path}`, () => {
    const folder = folderAddress(system, path);
    for (const page of PAGES) {
      for (const at of [`${folder}${FILE[page]}`, `${browser}/${FILE[page]}`]) {
        assert.equal(isAllowedRequest(at, folder), true, at);
        assert.equal(senderAt(at, folder), page, at);
      }
    }
    for (const file of APP_FILES) assert.equal(isAllowedRequest(`${browser}/${file}`, folder), true, file);
  });

  test(`${system}: nothing beside or above the app's own files in ${path}, however it is written`, () => {
    const folder = folderAddress(system, path);
    const page = FILE.presenter;
    const refused = [
      // Beside them, above them, and the folder itself.
      ...["", "main.cjs", "preload.cjs", "other.html", `${page}x`, `x/${page}`, `fonts/${page}`, "fonts/", `../${page}`, `../dist2/${page}`, `%2e%2e/${page}`, `.%2E/dist2/${page}`, `fonts/../../${page}`],
      // Other spellings of a name: letter case, a slash or a backslash that is encoded, a second reading of "%".
      ...["Presenter.html", `/${page}`, `${page}/`, `${page}%20`, `${page}.`, `${page}%00`, `${page}::$DATA`, `fonts%2F..%2F${page}`, `fonts%5C..%5C${page}`, `..%2Fdist%2F${page}`, "%2570resenter.html", "presenter%2ehtml%", "%ff", "%C0%AF"],
      // What the browser never writes.
      ...[` ${page}`, `${page} `, `${page}\n`, `pre\tsenter.html`, `.\\${page}`, "presentér.html"],
    ].map((name) => folder + name);
    // The same text without its last folder, the folder's name with more after it, and other schemes and hosts.
    refused.push(`${folder.slice(0, -1)}2/${page}`, `${folder.slice(0, -1)}${page}`, `${folder.slice(0, -1)}%2F${page}`, `${folder.slice(0, -1)}%5C${page}`);
    const rest = folder.replace(/^file:\/\/[^/]*/, "");
    refused.push(folder.replace("file:", "http:") + page, folder.replace("file:", "sftp:") + page, `https://example.invalid${rest}${page}`, `http://localhost${rest}${page}`, `file://other${rest}${page}`, `file://u:p@other${rest}${page}`, `file:////server${rest}${page}`, `filesystem:file://${rest}${page}`, `blob:file://${rest}${page}`, `view-source:${folder}${page}`, `cbp-mix://play${rest}${page}`, page, rest, "");
    for (const at of refused) {
      assert.equal(isAllowedRequest(at, folder, 7, () => true, () => true), false, at);
      assert.equal(senderAt(at, folder), null, at);
    }
  });
}

test("each way of writing an address is taken in one stated way", () => {
  const FOLDER = "file:///C:/app/dist/";
  const PAGE = `${FOLDER}room.html`;
  // The same file: resolved dots, one reading of the percent signs, the drive letter's case, localhost, a query, a fragment.
  for (const same of ["file:///C:/app/./x/../dist/room.html", "file:///C:/app/%2E/x/%2e%2E/dist/room.html", "file:///C:/%61pp/dist/room%2Ehtml", "file:///c:/app/dist/room.html", "FILE://localhost/C:/app/dist/room.html", `${PAGE}?scene=off`, `${PAGE}#x`, `${PAGE}?a=/../..#b%2F`]) {
    assert.equal(sameFile(same, PAGE), true, same);
    assert.equal(isAppFile(same, FOLDER), true, same);
  }
  // Another file, or no address at all: another drive, letter case, a server, and the encoded slash even in the app's own place.
  for (const other of ["file:///D:/app/dist/room.html", "file:///C:/App/dist/room.html", "file:///app/dist/room.html", "file://C/app/dist/room.html", "file://server/C:/app/dist/room.html", "file:///C:/app%2Fdist/room.html", "file:///C:/app%5Cdist/room.html", "file:///C:/app/dist/room.html%3Fx", "file:///C:/app/dist/room.html%23x"]) {
    assert.equal(sameFile(other, PAGE), false, other);
    assert.equal(isAppFile(other, FOLDER), false, other);
  }
  // Two servers, and one server by its name in capitals.
  assert.equal(sameFile("file://one/s/room.html", "file://two/s/room.html"), false);
  assert.equal(sameFile("file://ONE/s/room.html", "file://one/s/room.html"), true);
  // A refused address is not even the same as itself, and a folder that is refused has no files.
  for (const bad of ["", "null", "about:blank", "https://x.invalid/", "file:///a%2Fb", "file:///100%/x"]) assert.equal(sameFile(bad, bad), false, bad);
  assert.equal(isAppFile("file:///100%/room.html", "file:///100%/"), false);
  assert.equal(isAppFile(PAGE, FOLDER.slice(0, -1)), false, "a folder's address ends with its slash");
});

test("the list of the app's own files is what the build makes for its pages", async () => {
  const made: string[] = [];
  for (const b of BUILDS) {
    const r = await build({ ...b, absWorkingDir: APP, write: false, logLevel: "silent" });
    made.push(...r.outputFiles!.map((f) => relative(join(APP, "dist"), f.path).replaceAll("\\", "/")));
  }
  const pages = readdirSync(join(APP, "src", "renderer")).filter((f) => f.endsWith(".html"));
  const shellOnly = ["main.cjs", "preload.cjs", "room-preload.cjs"];
  assert.deepEqual([...APP_FILES].sort(), [...made.filter((f) => !shellOnly.includes(f)), ...pages].sort());
});

const ADDRESS = "(\\w+\\.)?(frameUrl|presenterUrl|listUrl|roomUrl|appDirUrl|LIST_URL|PRESENTER_URL|APP_DIR_URL|requested)\\b";
const comparesText = new RegExp(`\\b${ADDRESS}\\s*[!=]=+(?!=|\\s*null\\b)|[!=]=+\\s*${ADDRESS}|\\.(startsWith|endsWith|includes|indexOf)\\(\\s*${ADDRESS}`);

test("the shell opens its pages by their address and compares addresses only through this module", () => {
  const files = (readdirSync(join(APP, "src", "main"), { recursive: true, encoding: "utf8" }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(APP, "src", "main", f));
  assert.ok(files.length > 50, "not vacuous");
  for (const bad of ["url === LIST_URL", "pageUrl(url) !== requested", "s.frameUrl == t.roomUrl", "url.startsWith(appDirUrl)"]) assert.ok(comparesText.test(bad), bad);
  assert.ok(!comparesText.test("if (requested !== null && !sameFile(url, requested)) return;"));
  for (const f of [...files, join(APP, "src", "core", "ipc-policy.ts")]) {
    const code = slashCode(readFileSync(f, "utf8"));
    // loadFile leaves a "%" of the folder's name as it is, so "a%20b" opens the folder "a b".
    assert.ok(!/\bloadFile\b/.test(code), `${f} opens a page by its path`);
    assert.ok(!comparesText.test(code), `${f} compares an address as text`);
  }
});
