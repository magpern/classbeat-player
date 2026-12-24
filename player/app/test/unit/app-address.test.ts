// The application's own scheme (#1329): the exact list of addresses that mean a file of the app, who gets each,
// and that nothing else does, however it is written. Everything that asks core/app-address.ts is asked here: the
// request filter, the scheme's handler (whose file reads are counted) and the checks of the IPC's senders.
// test/e2e/own-scheme.e2e.test.ts asks the running app the same.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { BUILDS } from "../../build-config.mjs";
import { APP_FILES, PAGE_ADDRESS, pageAt, pageIn } from "../../src/core/app-address.ts";
import { isRoomSender, pageOf } from "../../src/core/ipc-policy.ts";
import { answerAppRequest } from "../../src/main/app-pages.ts";
import type { AppRequest } from "../../src/main/app-pages.ts";
import { isAllowedRequest } from "../../src/main/web-preferences.ts";
import { REPO } from "./fixtures.ts";
import { slashCode } from "./rule-sources.ts";

const APP = join(REPO, "player", "app");
const FONTS = ["atkinson-hyperlegible-latin-400-normal", "atkinson-hyperlegible-latin-700-normal", "big-shoulders-display-latin-600-normal", "big-shoulders-display-latin-800-normal"];
const [HTML, JS, CSS, FONT] = ["text/html; charset=utf-8", "text/javascript; charset=utf-8", "text/css; charset=utf-8", "font/woff2"];

type Page = "list" | "presenter" | "room";
const PAGES: readonly Page[] = ["list", "presenter", "room"];
/** Written out here on purpose: every address of the app, whose it is, its type, and whether it is the page itself. */
const TABLE: readonly (readonly [address: string, page: Page, file: string, type: string, document: boolean])[] = [
  ["cbp-app://list/classlist.html", "list", "classlist.html", HTML, true],
  ["cbp-app://list/classlist.js", "list", "classlist.js", JS, false],
  ["cbp-app://list/classlist.css", "list", "classlist.css", CSS, false],
  ...FONTS.map((f) => [`cbp-app://list/fonts/${f}.woff2`, "list", `fonts/${f}.woff2`, FONT, false] as const),
  ["cbp-app://presenter/presenter.html", "presenter", "presenter.html", HTML, true],
  ["cbp-app://presenter/presenter.js", "presenter", "presenter.js", JS, false],
  ["cbp-app://presenter/presenter.css", "presenter", "presenter.css", CSS, false],
  ["cbp-app://room/room.html", "room", "room.html", HTML, true],
  ["cbp-app://room/room.js", "room", "room.js", JS, false],
  ["cbp-app://room/room.css", "room", "room.css", CSS, false],
  ["cbp-app://room/room-scene.js", "room", "room-scene.js", JS, false],
  ["cbp-app://room/room-scene.css", "room", "room-scene.css", CSS, false],
  ...FONTS.map((f) => [`cbp-app://room/room-fonts/${f}.woff2`, "room", `room-fonts/${f}.woff2`, FONT, false] as const),
];
/** Everyone who can ask: the shell, each page, an opaque origin, and others. */
const ASKERS: readonly (string | undefined)[] = [undefined, ...PAGES.map((p) => `cbp-app://${p}`), "null", "", "file://", "cbp-app://", "cbp-app://list/", "cbp-app://list:0", "cbp-mix://play", "https://example.invalid"];

// An install folder with every character that addresses write in more than one way, with the app's files,
// files beside them that a page must never get, and one above them.
let root: string;
let folder: string;
before(() => {
  root = mkdtempSync(join(tmpdir(), "app-address-"));
  folder = join(root, "a~1 [x]^ 100% p%41 #1 it's åé日", "dist");
  for (const name of [...APP_FILES, "main.cjs", "preload.cjs", "room-preload.cjs", "other.html", "fonts/presenter.html", "../package.json", "../presenter.html"]) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), `this is ${name}`);
  }
});
after(() => rmSync(root, { recursive: true, force: true }));

/** What the handler answers and which files it read. */
async function answer(url: string, initiatorOrigin?: string, method = "GET"): Promise<{ res: Response; read: string[] }> {
  const read: string[] = [];
  const req: AppRequest = { url, method, ...(initiatorOrigin === undefined ? {} : { initiatorOrigin }) };
  const res = await answerAppRequest(req, folder, async (path) => {
    read.push(relative(folder, path).replaceAll("\\", "/"));
    return readFileSync(path);
  });
  return { res, read };
}
async function nothing(url: string, initiatorOrigin?: string, method = "GET"): Promise<void> {
  const label = `${method} ${JSON.stringify(url)} from ${initiatorOrigin}`;
  // Every play is live: what is refused is refused by the app's own list.
  if (!url.startsWith("cbp-mix://play/0") && !url.startsWith("cbp-local://play/0")) assert.equal(isAllowedRequest({ url, method, initiatorOrigin, webContentsId: 7 }, () => true, () => true), false, label);
  const { res, read } = await answer(url, initiatorOrigin, method);
  assert.deepEqual([res.type, res.status, res.body, [...res.headers], read], ["error", 0, null, [], []], label);
}

test("each address of the app gets its one file, with its fixed type, for the one that may ask", async () => {
  for (const [address, page, file, type, document] of TABLE) {
    for (const asker of ASKERS) {
      if (asker !== (document ? undefined : `cbp-app://${page}`)) {
        await nothing(address, asker);
        continue;
      }
      assert.equal(isAllowedRequest({ url: address, method: "GET", initiatorOrigin: asker }), true, address);
      const { res, read } = await answer(address, asker);
      assert.deepEqual(read, [file]);
      assert.equal(await res.text(), `this is ${file}`);
      assert.deepEqual([...res.headers].sort(), [["cache-control", "no-store"], ["content-type", type], ["x-content-type-options", "nosniff"]]);
    }
  }
});

test("only a GET is answered", async () => {
  for (const [address, page, , , document] of TABLE) for (const method of ["HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "get", ""]) await nothing(address, document ? undefined : `cbp-app://${page}`, method);
});

test("a file that cannot be read is no answer, and says nothing of where it was looked for", async () => {
  const res = await answerAppRequest({ url: "cbp-app://list/classlist.html", method: "GET" }, join(root, "gone"));
  assert.deepEqual([res.type, res.body], ["error", null]);
});

/** Which page the IPC takes a sender at this address and origin for, in the main window or in the room's. */
function senderAt(frameUrl: string, frameOrigin: string): Page | null {
  const from = { senderId: 7, topFrame: true, frameUrl, frameOrigin };
  return pageOf(from, { presenterId: 7 }) ?? (isRoomSender(from, { roomId: 7 }) ? "room" : null);
}

test("the IPC takes a sender for a page only at that page's address and its origin", () => {
  for (const [address, page, , , document] of TABLE) {
    assert.equal(senderAt(address, `cbp-app://${page}`), document ? page : null, address);
    assert.equal(pageAt(address), document ? page : null, address);
    for (const origin of ASKERS) if (origin !== undefined && origin !== `cbp-app://${page}`) assert.equal(senderAt(address, origin), null, `${address} of ${origin}`);
  }
  assert.deepEqual(PAGE_ADDRESS, { list: TABLE[0]![0], presenter: TABLE[7]![0], room: TABLE[10]![0] });
  assert.equal(pageIn({ url: PAGE_ADDRESS.list, origin: "cbp-app://presenter" }), null);
});

test("nothing else is a file of the app, however it is written", async () => {
  for (const page of PAGES) {
    const at = PAGE_ADDRESS[page];
    const origin = `cbp-app://${page}`;
    const name = at.slice(origin.length + 1);
    const refused = [
      // Beside the app's files, above them, the folder itself, and names that every object has.
      ...["", "/", "main.cjs", "preload.cjs", "room-preload.cjs", "other.html", `${name}x`, `x/${name}`, `fonts/${name}`, "fonts/", "fonts", `../${name}`, "../package.json", `../dist/${name}`, `./${name}`, `fonts/../${name}`, "constructor", "__proto__", "package.json"],
      // Other spellings: a doubled slash, an encoded one, dots and names that are encoded, letter case, the ends of a name.
      ...[`/${name}`, `/dist/${name}`, `fonts//${FONTS[0]}.woff2`, `fonts%2F${FONTS[0]}.woff2`, `fonts%2f${FONTS[0]}.woff2`, `fonts%5C${FONTS[0]}.woff2`, `fonts\\${FONTS[0]}.woff2`, `%2F${name}`, `..%2F${name}`, `%2e%2e/${name}`, `.%2E/package.json`, `%2570${name.slice(1)}`, `%${name.charCodeAt(0).toString(16)}${name.slice(1)}`, name.toUpperCase(), `${name[0]!.toUpperCase()}${name.slice(1)}`],
      ...[`${name}/`, `${name}.`, `${name}%20`, `${name} `, ` ${name}`, `${name}%00`, `${name}\0`, `${name}\n`, `${name}::$DATA`, `${name};x`, "%ff", "%"],
      // A query and a fragment: no page of the app has one.
      ...[`${name}?`, `${name}?scene=off`, `${name}?x=/../..`, `${name}#`, `${name}#x`],
    ].map((n) => `${origin}/${n}`);
    // Other hosts, a port, a user, no host, other schemes, wrappers, the files' own addresses and paths.
    refused.push(origin, `cbp-app://${page}.x/${name}`, `cbp-app://x.${page}/${name}`, `cbp-app://${page}./${name}`, `cbp-app://${page}:80/${name}`, `cbp-app://${page}:/${name}`, `cbp-app://u:p@${page}/${name}`, `cbp-app://@${page}/${name}`, `cbp-app://${page.toUpperCase()}/${name}`, `cbp-app:///${name}`, `cbp-app:///${page}/${name}`, `cbp-app:/${page}/${name}`, `cbp-app:${page}/${name}`, `cbp-app://localhost/${name}`, `cbp-app://dist/${name}`, `cbp-app://play/${name}`);
    refused.push(`CBP-APP://${page}/${name}`, `cbp-app2://${page}/${name}`, `cbp-mix://${page}/${name}`, `cbp-local://${page}/${name}`, `http://${page}/${name}`, `https://${page}/${name}`, `file://${page}/${name}`, `filesystem:${at}`, `blob:${at}`, `view-source:${at}`, ` ${at}`, `${at} `, name, `/${name}`, `//${page}/${name}`, `file://${encodeURI(folder)}/${name}`, `file:///${name}`, join(folder, name), "about:blank", "about:srcdoc", "data:text/html,x", "devtools://devtools/x", "");
    // Another page's file, under this page's host.
    refused.push(...TABLE.filter(([, p]) => p !== page).map(([, , file]) => `${origin}/${file}`));
    for (const url of refused) {
      await nothing(url);
      await nothing(url, origin);
      assert.equal(senderAt(url, origin), null, url);
    }
  }
  // An id of a play is no file, and a file's name is no play.
  await nothing(`cbp-mix://play/${"0".repeat(32)}`);
  await nothing(`cbp-local://play/${"0".repeat(32)}`);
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
  assert.deepEqual([...APP_FILES].sort(), TABLE.map(([, , file]) => file).sort());
});

// What makes or opens an address in the shell, and what compares one.
const ADDRESS = "(\\w+\\.)?(frameUrl|frameOrigin|initiatorOrigin|requested|PAGE_ADDRESS(\\.\\w+|\\[\\w+\\])?)";
const comparesText = new RegExp(`(?<![\\w.])${ADDRESS}\\s*[!=]=+(?!=|\\s*null\\b)|[!=]=+\\s*${ADDRESS}(?![\\w.])|\\.(startsWith|endsWith|includes|indexOf)\\(\\s*${ADDRESS}`);
const opensFile = /\bloadFile\b|\bpathToFileURL\b|["'`]file:(?!")|\bfileURLToPath\b/;
const opens = /\.loadURL\(([^)]*)\)/g;

test("the shell opens its pages by their fixed addresses, never a file, and compares addresses only through this module", () => {
  const files = (readdirSync(join(APP, "src", "main"), { recursive: true, encoding: "utf8" }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(APP, "src", "main", f));
  assert.ok(files.length > 50, "not vacuous");
  for (const bad of ["url === PAGE_ADDRESS.list", "s.frameUrl == t.roomUrl", "s.frameOrigin === x", "url.startsWith(PAGE_ADDRESS.room)", "PAGE_ADDRESS[page] !== url", "r.initiatorOrigin === mine"]) assert.ok(comparesText.test(bad), bad);
  assert.ok(!comparesText.test("if (requested !== null) return;"));
  for (const bad of ["w.loadFile(x)", "pathToFileURL(DIST)", "`file://${x}`", "'file:///x'"]) assert.ok(opensFile.test(bad), bad);
  const opened: string[] = [];
  for (const f of [...files, join(APP, "src", "core", "ipc-policy.ts")]) {
    const code = slashCode(readFileSync(f, "utf8"));
    assert.ok(!opensFile.test(code), `${f} makes or opens the address of a file`);
    // main.ts compares which page it asked for (a page's name), not its address.
    assert.ok(!comparesText.test(code.replace("page !== requested", "")), `${f} compares an address as text`);
    opened.push(...[...code.matchAll(opens)].map((m) => m[1]!));
  }
  assert.deepEqual(opened.sort(), ["PAGE_ADDRESS.list", "PAGE_ADDRESS.room", "PAGE_ADDRESS[page]"]);
});
