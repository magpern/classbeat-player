// The running app's own scheme (#1329): what the browser really gets and says, where the unit tests
// (app-address.test.ts) hold the rules. Each page has an origin and an address of its own,
// files are for the page they belong to, no page opens as a file, and no page keeps anything.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { ElectronApplication, Page } from "playwright-core";
import { APP_FILES, PAGE_ADDRESS } from "../../src/core/app-address.ts";
import { secureWebPreferences } from "../../src/main/web-preferences.ts";
import { APP_DIR, closeApp, launch } from "./launch.ts";
import { menu, onPage, openClassFile, theRoom, waitFor, windowCount } from "./room-helpers.ts";

const T = { timeout: 90_000 };
const BLOCKED = "ERR_BLOCKED_BY_CLIENT";
let userData: string;
let app: ElectronApplication;
let page: Page;
/** Everything asked for since the start: what became of it, and who asked. */
interface Asked {
  readonly url: string;
  readonly by: string | null;
  readonly was: string;
}

before(async () => {
  userData = mkdtempSync(join(tmpdir(), "player-scheme-"));
  ({ app, page } = await launch({ page: "list", userData }));
  await app.evaluate(({ session }) => {
    const g = globalThis as unknown as { __asked: unknown[] };
    g.__asked = [];
    session.defaultSession.webRequest.onCompleted((d) => void g.__asked.push({ url: d.url, by: d.initiatorOrigin ?? null, was: String(d.statusCode) }));
    session.defaultSession.webRequest.onErrorOccurred((d) => void g.__asked.push({ url: d.url, by: d.initiatorOrigin ?? null, was: d.error.replace("net::", "") }));
  });
});
after(async () => {
  await closeApp(app);
  rmSync(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});
const asked = (): Promise<Asked[]> => app.evaluate(() => (globalThis as unknown as { __asked: Asked[] }).__asked);

/** What a page says of itself: its origin, its sheets that can be read (its own origin's), and its fonts. */
const says = (p: Page) =>
  p.evaluate(async () => {
    const fonts = await Promise.allSettled([...document.fonts].map((f) => f.load()));
    return { origin: window.origin, sheets: [...document.styleSheets].map((s) => s.cssRules.length > 0), fonts: fonts.filter((f) => f.status === "fulfilled").length };
  });
/** Asking the browser for another address without a load: what became of it. */
const readdress = (p: Page, url: string) =>
  p.evaluate((to) => {
    try {
      history.replaceState(null, "", to);
      return "done";
    } catch (e) {
      return (e as Error).name;
    }
  }, url);

test("each page has an origin of its own, with its own address, styles and fonts", T, async () => {
  assert.deepEqual(await says(page), { origin: "cbp-app://list", sheets: [true], fonts: 4 });
  for (const to of [PAGE_ADDRESS.presenter, PAGE_ADDRESS.room, "file:///etc/hostname"]) assert.equal(await readdress(page, to), "SecurityError", to);
  await openClassFile(app);
  await onPage(page, "presenter.html");
  assert.deepEqual(await says(page), { origin: "cbp-app://presenter", sheets: [true], fonts: 0 });
  assert.equal(await readdress(page, PAGE_ADDRESS.list), "SecurityError");
  const room = await theRoom(app);
  assert.deepEqual(await says(room), { origin: "cbp-app://room", sheets: [true, true], fonts: 4 });
  // The frames as the shell's sender check sees them; the order of getAllWindows() is the system's.
  const frames = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .map((w) => [w.webContents.mainFrame.url, w.webContents.mainFrame.origin])
        .sort(),
    );
  assert.deepEqual(await frames(), [[PAGE_ADDRESS.presenter, "cbp-app://presenter"], [PAGE_ADDRESS.room, "cbp-app://room"]]);
  await menu(app, "class-list");
  await onPage(page, "classlist.html");
  await waitFor(async () => (await windowCount(app)) === 1, 10_000, "the room window closing with the class");
  assert.deepEqual(await frames(), [[PAGE_ADDRESS.list, "cbp-app://list"]]);
});

test("inside its own origin a page's other address is no page to the shell", T, async () => {
  const listView = () => page.evaluate(() => (window as unknown as { player: { listView(): Promise<unknown> } }).player.listView());
  assert.notEqual(await listView(), null);
  for (const to of ["cbp-app://list/classlist.html?x", "cbp-app://list/classlist.html#x", "cbp-app://list/presenter.html"]) {
    assert.equal(await readdress(page, to), "done");
    assert.equal(await listView(), null, to);
  }
  assert.equal(await readdress(page, PAGE_ADDRESS.list), "done");
  assert.notEqual(await listView(), null);
});

test("every file was asked for by its own page, and nothing was asked for by any other way", T, async () => {
  const all = await asked();
  // The class list opened again, the presenter and the room: every file of theirs, fonts included.
  assert.deepEqual([...new Set(all.map((a) => a.url.replace(/^cbp-app:\/\/\w+\//, "")))].sort(), [...APP_FILES].sort());
  for (const a of all) {
    assert.equal(a.was, "200", a.url);
    assert.equal(a.by, a.url.endsWith(".html") ? null : /^cbp-app:\/\/\w+/.exec(a.url)![0], a.url);
  }
});

test("a page gets no file of another page, and nothing by fetch or a worker", T, async () => {
  const got = await page.evaluate(async () => {
    const out: Record<string, string> = {};
    const tries: readonly (readonly [string, HTMLElement])[] = [
      ["script", Object.assign(document.createElement("script"), { src: "cbp-app://room/room.js" })],
      ["a file beside its own", Object.assign(document.createElement("script"), { src: "main.cjs" })],
      ["style", Object.assign(document.createElement("link"), { rel: "stylesheet", href: "cbp-app://presenter/presenter.css" })],
      ["its own style", Object.assign(document.createElement("link"), { rel: "stylesheet", href: "classlist.css" })],
    ];
    for (const [name, el] of tries) {
      out[name] = await new Promise<string>((done) => {
        el.addEventListener("load", () => done("loaded"));
        el.addEventListener("error", () => done("refused"));
        document.head.append(el);
      });
      el.remove();
    }
    out.fetch = await fetch("classlist.js").then(() => "answered", () => "refused");
    out.worker = "serviceWorker" in navigator ? await navigator.serviceWorker.register("classlist.js").then(() => "registered", () => "refused") : "refused";
    return out;
  });
  assert.deepEqual(got, { script: "refused", "a file beside its own": "refused", style: "refused", "its own style": "loaded", fetch: "refused", worker: "refused" });
});

test("no page opens as a file, with a query, or under another page's host; the shell's own requests get no script", T, async () => {
  const urls = [
    PAGE_ADDRESS.presenter,
    pathToFileURL(join(APP_DIR, "dist", "presenter.html")).href,
    `${PAGE_ADDRESS.presenter}?x`,
    "cbp-app://list/presenter.html",
    "cbp-app://list/main.cjs",
    "cbp-app://list//classlist.html",
    "cbp-app://list/%63lasslist.html",
    "cbp-app://other/classlist.html",
    "cbp-app://room/room.js",
  ];
  const became = await app.evaluate(
    async ({ BrowserWindow }, { secure, urls }) => {
      const out: string[] = [];
      for (const url of urls) {
        const w = new BrowserWindow({ show: false, webPreferences: secure });
        out.push(await w.loadURL(url).then(() => "opened", (e: { code?: string }) => e.code ?? "failed"));
        w.destroy();
      }
      return out;
    },
    { secure: secureWebPreferences(join(APP_DIR, "dist", "preload.cjs")), urls },
  );
  assert.deepEqual(became, ["opened", ...urls.slice(1).map(() => BLOCKED)]);
  // The browser itself drops a port and a user and resolves dots, so these are the page's one address by the time anyone asks.
  const same = await app.evaluate(
    async ({ BrowserWindow }, secure) => {
      const w = new BrowserWindow({ show: false, webPreferences: secure });
      const out: string[] = [];
      for (const url of ["CBP-APP://u@LIST:80/x/../classlist.html", "cbp-app://list/%2e%2e/classlist.html"]) {
        await w.loadURL(url);
        out.push(w.webContents.getURL(), w.webContents.mainFrame.origin);
      }
      w.destroy();
      return out;
    },
    secureWebPreferences(join(APP_DIR, "dist", "preload.cjs")),
  );
  assert.deepEqual(same, [PAGE_ADDRESS.list, "cbp-app://list", PAGE_ADDRESS.list, "cbp-app://list"]);
});

test("no page keeps anything by its origin", T, async () => {
  // Looked for before the page is asked, which could make an empty folder.
  const folders = readdirSync(userData);
  for (const kind of ["IndexedDB", "databases", "File System", "Service Worker", "WebStorage"]) assert.ok(!folders.includes(kind), kind);
  const kept = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, cookie: document.cookie, databases: (await indexedDB.databases()).length }));
  assert.deepEqual(kept, { local: 0, session: 0, cookie: "", databases: 0 });
  // Nor does any script of theirs name a way to, or a setting that the browser keeps for an origin.
  const keeps = /localStorage|sessionStorage|indexedDB|document\.cookie|cookieStore|\bcaches\b|serviceWorker|navigator\.storage|BroadcastChannel|setSinkId|mediaDevices|requestFileSystem|openDatabase/i;
  for (const f of APP_FILES.filter((n) => n.endsWith(".js"))) assert.doesNotMatch(readFileSync(join(APP_DIR, "dist", f), "utf8"), keeps, f);
});
