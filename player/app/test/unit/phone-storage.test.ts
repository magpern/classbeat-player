// Guard: in the phone app's pages only rider mode (player/mobile/src/rider/) keeps anything in the web view:
// local and session storage, IndexedDB, Cache Storage, cookies and the rest of what a page can store. A mode switch,
// and a start after instructor mode, drop all of it (ModeHolder.kt, ModeHolder.swift). Every module of the shipped
// bundles is read, wherever it lies, and every source under player/mobile/src/. esbuild reads each one first: the comments go,
// an escaped name is written out and joined strings are one. Capacitor's own module has a cookie store that native code
// refuses (PluginPolicy.kt); it is left out here, and no page may name it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { build, transform } from "esbuild";
import { buildOptions } from "../../../mobile/build-config.mjs";
import { PAGES, pageHtml } from "../../../mobile/src/page.ts";
import { REPO } from "./fixtures.ts";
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
  assert.deepEqual(hits, []);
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
