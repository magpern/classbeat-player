// Guard: in the phone app's pages only rider mode (player/mobile/src/rider/) keeps anything in the web view:
// local and session storage, IndexedDB, Cache Storage, cookies and the rest of what a page can store. A mode switch,
// and a start after instructor mode, drop all of it (ModeHolder.kt, ModeHolder.swift). Every module of the shipped
// bundles is read, wherever it lies, and every source under player/mobile/src/. esbuild reads each one first: the comments go,
// an escaped name is written out and joined strings are one. Capacitor's own module has a cookie store that native code
// refuses (PluginPolicy.kt); it is left out here, and no page may name it.
// What the other pages use of the browser's `navigator` and `window` is listed by exact name in page-globals-check.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { build, transform } from "esbuild";
import { buildOptions } from "../../../mobile/build-config.mjs";
import { PAGES, pageHtml } from "../../../mobile/src/page.ts";
import { REPO } from "./fixtures.ts";
import { HANDED_ON, NAVIGATOR, pageGlobals, told, WINDOW } from "./page-globals-check.ts";
import { MOBILE, mobileFiles } from "./rule-sources.ts";

const STORES =
  /localStorage|sessionStorage|indexedDB|\bIDB[A-Z]\w*|\bcaches\b|\bCacheStorage\b|cookie|\bnavigator\s*(\?\.|\.)\s*(storage|serviceWorker|webkit\w*Storage)\b|\bstorage\b[^{}]*\}\s*=\s*(\w+\s*\.\s*)*navigator\b|\bStorageManager\b|\bopenDatabase\b|requestFileSystem|showSaveFilePicker/i;
const RIDER = "player/mobile/src/rider/";

/** The module as esbuild writes it, without types, comments or escapes. */
async function plain(path: string, text: string): Promise<string> {
  const loader = path.endsWith(".json") ? "json" : /\.[cm]?js$/.test(path) ? "js" : "ts";
  return (await transform(text, { loader, minifySyntax: true, legalComments: "none", charset: "utf8", target: "esnext" })).code;
}
const stores = async (path: string, text: string): Promise<boolean> => !path.startsWith(RIDER) && STORES.test(await plain(path, text));

/** Fails with each use that is there and with what to do about it. */
const none = (uses: readonly string[]): void => assert.equal(uses.length, 0, told(uses));

/** Every script of the shipped bundles and of the app's pages, by its path in the repository. */
async function modules(): Promise<string[]> {
  const built = await build({
    ...buildOptions("unused"), absWorkingDir: MOBILE, write: false, metafile: true, logLevel: "silent",
    external: ["@capacitor/core"], nodePaths: [join(REPO, "player", "app", "node_modules")],
  });
  const bundled = Object.keys(built.metafile!.inputs).map((p) => join(MOBILE, p));
  const own = mobileFiles(join(MOBILE, "src"), /\.[cm]?[jt]s$/);
  return [...new Set([...bundled, ...own])].filter((p) => !/\.(css|woff2)$/.test(p)).map((p) => relative(REPO, p).split(sep).join("/")).sort();
}

test("only rider mode's own sources use the web view's storage", async () => {
  const paths = await modules();
  for (const seen of ["player/mobile/src/rider/app.ts", "player/mobile/src/instructor.ts", "web/src/main.ts", "player/app/src/renderer/room.ts"]) assert.ok(paths.includes(seen), seen);
  const hits: string[] = [];
  for (const p of paths) if (await stores(p, readFileSync(join(REPO, p), "utf8"))) hits.push(p);
  none(hits.map((p) => `${p}: uses the web view's storage`));
  for (const name of Object.keys(PAGES) as (keyof typeof PAGES)[]) assert.doesNotMatch(pageHtml(name), STORES, name);
  // The scan sees the one use there is, when rider mode's folder is not left out.
  assert.match(await plain("app.ts", readFileSync(join(REPO, RIDER, "app.ts"), "utf8")), STORES);
});

test("every way to the web view's storage is caught outside rider mode, and its folder alone is let through", async () => {
  const planted = [
    'localStorage.setItem("a", b);', "const s = window.localStorage;", 'window["localStorage"].clear();', 'const s = window["local" + "Storage"];', 'const s = window[`local${"Storage"}`];', "const s = local\\u0053torage;",
    "const { localStorage: s } = window;", 'const s = sessionStorage.getItem("a");', 'const r = indexedDB.open("a");', "const d = e instanceof IDBDatabase;",
    'const c = await caches.open("a");', 'document.cookie = "a=b";', 'document["cookie"] = b;', 'await cookieStore.set("a", "b");', 'const { CapacitorCookies: c } = await import("@capacitor/core");',
    "const d = await navigator.storage.getDirectory();", 'const d = await navigator["storage"].getDirectory();', "const { storage } = navigator;", "const { storage: s } = window.navigator;",
    'await navigator.serviceWorker.register("a.js");', "const s = navigator.webkitPersistentStorage;", "webkitRequestFileSystem(0, 1, f);",
  ];
  for (const path of ["player/mobile/src/instructor.ts", "player/mobile/src/rider.ts", "web/src/main.ts"]) {
    const text = readFileSync(join(REPO, path), "utf8");
    for (const line of planted) assert.ok(await stores(path, `${text}\nexport async function planted(b, e, f) { ${line} }\n`), `${path}: ${line}`);
  }
  assert.ok(!(await stores(`${RIDER}app.ts`, planted[0]!)));
  assert.ok(!(await stores("web/src/main.ts", "// localStorage\nconst storage = 1; /* document.cookie */\n")));
});

/** What a module outside rider mode's folder uses of `navigator` and `window` that is on no list. */
const globals = async (path: string, text: string): Promise<string[]> => (path.startsWith(RIDER) ? [] : pageGlobals(path, await plain(path, text)));

test("the other pages use navigator and window only by the names on the lists", async () => {
  const paths = await modules();
  const hits: string[] = [];
  let all = "";
  for (const p of paths) {
    const text = readFileSync(join(REPO, p), "utf8");
    for (const hit of await globals(p, text)) hits.push(`${p}: ${hit}`);
    if (!p.startsWith(RIDER)) all += await plain(p, text);
  }
  none(hits);
  // Nothing is listed that no page uses.
  for (const p of Object.keys(HANDED_ON)) assert.ok(paths.includes(p), told([`HANDED_ON: no page has ${p}`]));
  for (const name of WINDOW) assert.match(all, new RegExp(`\\bwindow\\.${name}\\b`), told([`WINDOW: no page uses ${name}`]));
  for (const name of NAVIGATOR) assert.match(all, new RegExp(`\\b(navigator|n|a)\\.${name}\\b`), told([`NAVIGATOR: no page uses ${name}`]));
  // The one function that is handed `navigator` reads these two names of it and keeps nothing.
  const platform = await plain("platform.ts", readFileSync(join(REPO, "web/src/sensors/core/platform.ts"), "utf8"));
  const read = "export function isIphone(a) {\n  return /iPhone|iPad|iPod/.test(a.userAgent) || /Macintosh/.test(a.userAgent) && a.maxTouchPoints > 1;\n}\n";
  assert.equal(platform, read, told([`web/src/sensors/core/platform.ts: isIphone is handed navigator and is now\n${platform}\nIf it still stores nothing, write it so in phone-storage.test.ts.`]));
});

test("a use of navigator or window that is on no list is caught outside rider mode", async () => {
  const planted = [
    "const n = navigator;", "f(navigator);", "f({ navigator });", "const { userAgent } = navigator;", "f(navigator[b]);", "f(navigator.locks);", "f(navigator?.locks);", "f(window.navigator.userAgent);",
    "const { navigator: n } = b;", "f(document.navigator);", "f((navigator as any).locks);", "let n; n = navigator;", "f(() => navigator);", "f([...navigator]);",
    'window.name = "a";', "f(window.name);", 'window["name"] = b;', 'window["na" + "me"] = b;', "window[b] = 1;", "const { name: n } = window;", "const w = window;", "f(window);", "f({ window });", "f(window?.name);", "f(window.window);",
    "f(self.name);", "const s = self;", "globalThis.name = b;", "f(top.name);", "f(parent.name);", "f(frames.name);", "f(opener.name);", 'name = "a";', "f(name);", "f({ name });", "f(document.defaultView);", "f(b.contentWindow);", "f(clientInformation);", "f(b.clientInformation);", "f(b.self);", "const { self: s } = b;", "const { defaultView: w } = document;", "f(win.name);", "f(win.self);", "f(win.parent.name);", 'f(win["name"]);', "f(win[b]);", "const w = win;", "let w; w = win;", "const { name: n } = win;", "const { name } = win;", "f(win);", "f({ win });",
    '{ const name = b; f(name); } name = "a";', "f((top) => top); f(top);", "for (const self of b) f(self); f(self);",
  ];
  const line = (l: string): string => `\nexport async function planted(b, f, win) { ${l} }\n`;
  for (const path of ["player/mobile/src/instructor.ts", "player/mobile/src/main.ts", "web/src/companion/wake.ts", "web/src/rider/sensor-panel.ts"]) {
    const text = readFileSync(join(REPO, path), "utf8");
    for (const l of planted) assert.equal((await globals(path, text + line(l))).length > 0, true, `${path}: ${l}`);
  }
  // The exact lines are allowed in their own file, once, and no further.
  const wake = readFileSync(join(REPO, "web/src/companion/wake.ts"), "utf8");
  for (const more of ["n.locks; return n.wakeLock &&", "f(n); return n.wakeLock &&"]) assert.notDeepEqual(await globals("web/src/companion/wake.ts", wake.replace("return n.wakeLock &&", more)), [], more);
  assert.notDeepEqual(await globals("web/src/main.ts", wake), []);
  // What is allowed: a listed name, the same names of something else, and words in a string or a comment.
  for (const l of ["f(navigator.wakeLock);", "f(window.location);", "f(b.name, { name: 1, top: 2 }, b.parent);", "const top = 1; f(top);", "f((name) => { f(name); });", "for (const self of b) f(self);", "const [{ parent }] = b; f(() => parent);", "try { f(); } catch (name) { f(name); }", "f(function top() { top(); });", 'f("window.name"); /* navigator */', "const { name: n } = b; f(n);", "f(win.document);", "f(b.win);", 'f(typeof window < "u");', "f(typeof navigator);"]) {
    assert.deepEqual(await globals("web/src/main.ts", line(l)), [], l);
  }
  assert.deepEqual(await globals("web/src/main.ts", 'export { name } from "./b.ts";\nexport { top as other, self } from "./c.ts";\n'), []);
  assert.deepEqual(await globals(`${RIDER}app.ts`, line(planted[0]!)), []);
});

test("a failure names the use and says what to do, for a new use and for an edited line alike", async () => {
  const wake = readFileSync(join(REPO, "web/src/companion/wake.ts"), "utf8");
  const edited = wake.replace("return n.wakeLock &&", "return n.wakeLock != null &&");
  assert.notEqual(edited, wake);
  for (const [path, text, use] of [["web/src/main.ts", "f(navigator.clipboard);", /navigator\.clipboard/], ["web/src/companion/wake.ts", edited, /a line of HANDED_ON is not there once: api\(\)/]] as const) {
    const uses = await globals(path, text);
    assert.throws(() => none(uses), (e: Error) => [use, /To do:/, /NAVIGATOR or WINDOW in player\/app\/test\/unit\/page-globals-check\.ts/, /HANDED_ON/, /Do not add storage/].every((part) => part.test(e.message)));
  }
});
