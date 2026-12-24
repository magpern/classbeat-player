// The built app, copied into a folder whose name has every character that addresses write in more than one
// way (#1310): each of its three pages opens there, runs its own script and style, and is answered by the shell.
// Nothing beside them opens.
import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { secureWebPreferences } from "../../src/main/web-preferences.ts";
import { APP_DIR, closeApp, launch } from "./launch.ts";
import { menu, onPage, openClassFile, theRoom, waitFor, windowCount } from "./room-helpers.ts";

const T = { timeout: 120_000 };
// Windows allows no "?" in a name.
const NAME = `RUNNER~1 åé日 [x]^ 100% a%20b p%41 #1 it's${process.platform === "win32" ? "" : " ?"}`;

let root: string;
let folder: string;
let app: ElectronApplication;
let page: Page;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "player-folder-"));
  folder = join(root, NAME);
  mkdirSync(folder);
  cpSync(join(APP_DIR, "dist"), join(folder, "dist"), { recursive: true });
  copyFileSync(join(APP_DIR, "package.json"), join(folder, "package.json"));
  // Beside the app's own files, in their folder and above it.
  for (const to of [["dist", "other.html"], ["presenter.html"]]) copyFileSync(join(folder, "dist", "presenter.html"), join(folder, ...to));
  // Linux: with no language set at all, Electron itself loses a path with letters outside ASCII. A desktop has one set.
  ({ app, page } = await launch({ page: "list", appDir: folder, env: { LC_ALL: "C.UTF-8" } }));
});
after(async () => {
  await closeApp(app);
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

type Api = Record<string, () => Promise<unknown>>;
const answered = (p: Page, api: "player" | "room", call: string): Promise<boolean> => p.evaluate(async ([a, c]) => (await (window as unknown as Record<string, Api>)[a!]![c!]!()) !== null, [api, call]);
/** How many style sheets the page has; one that did not load is not counted. */
const sheets = (p: Page): Promise<number> => p.evaluate(() => document.styleSheets.length);

test("the class list opens and is answered", T, async () => {
  assert.equal(await app.evaluate(({ app: electron }) => electron.getAppPath()), folder);
  await page.waitForSelector("#app[data-body]");
  assert.equal(await answered(page, "player", "listView"), true);
  assert.equal(await sheets(page), 1);
});

test("the presenter and the room screen open with a class and are answered, and the class list comes back", T, async () => {
  const title = await openClassFile(app);
  await onPage(page, "presenter.html");
  await page.waitForFunction((t) => document.getElementById("title")?.textContent === t, title);
  assert.equal(await answered(page, "player", "getState"), true);
  assert.equal(await answered(page, "player", "listView"), false, "the presenter is not the class list");
  assert.equal(await sheets(page), 1);
  const room = await theRoom(app);
  await room.waitForFunction((t) => document.querySelector(".intro h1")?.textContent === t, title);
  assert.equal(await answered(room, "room", "state"), true);
  const fonts = await room.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((f) => f.status === "loaded");
  });
  assert.equal(fonts, true, "the room screen's own fonts");
  await menu(app, "class-list");
  await onPage(page, "classlist.html");
  await waitFor(async () => (await windowCount(app)) === 1, 10_000, "the room window closing with the class");
  assert.equal(await answered(page, "player", "listView"), true);
});

test("a page beside the app's own files or above them does not open", T, async () => {
  // The preload by its real path, the only one the shell lets a window have: macOS reaches its temporary folder through a link.
  const opened = await app.evaluate(
    async ({ BrowserWindow }, { secure, files }) => {
      const out: string[] = [];
      for (const file of files) {
        const w = new BrowserWindow({ show: false, webPreferences: secure });
        out.push(await w.loadURL(file).then(() => "opened", (e: { code?: string }) => e.code ?? "failed"));
        w.destroy();
      }
      return out;
    },
    { secure: secureWebPreferences(join(realpathSync(folder), "dist", "preload.cjs")), files: await addresses() },
  );
  assert.deepEqual(opened, ["opened", "ERR_BLOCKED_BY_CLIENT", "ERR_BLOCKED_BY_CLIENT"]);
});

/** The presenter page's address, then those of its copies, made from the one the browser itself shows. */
async function addresses(): Promise<string[]> {
  const dist = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getURL())).replace(/classlist\.html$/, "");
  return [`${dist}presenter.html`, `${dist}other.html`, `${dist}../presenter.html`];
}
