// Keep-awake on the built app (#159 review): the display-sleep blocker is held while a class runs and let go when the presenter
// window closes and when the application is about to quit (main.ts: presenter `closed`, app `will-quit`). The unit tests show the
// blocker's own balance; this shows main.ts really calls release at both. Electron's powerSaveBlocker is wrapped from outside so each
// start and stop is written, in order with the two events, to a file the test reads (it survives the app quitting). Fake backend on
// loopback, no network, no real account.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { document as classDocument, ID_A } from "../unit/sync-fixtures.ts";
import { closeApp, launch } from "./launch.ts";
import { startBackend } from "./room-backend.ts";
import { onPage, theRoom, waitFor, within } from "./room-helpers.ts";

const T = { timeout: 120_000 };
const dir = mkdtempSync(join(tmpdir(), "player-e2e-awake-"));
const logFile = join(dir, "blocker.log");
let server: Server;
let app: ElectronApplication | undefined;
let page: Page;
let closed = false;

/** The wrapped blocker's lines: `start`, `stop`, and the markers `presenter-closed` and `will-quit` written after the app's own handlers. */
const lines = (): string[] => {
  try {
    return readFileSync(logFile, "utf8").split("\n").filter((l) => l !== "");
  } catch {
    return [];
  }
};

beforeEach(async () => {
  rmSync(logFile, { force: true });
  let origin: string;
  ({ server, origin } = await startBackend(classDocument("Keep awake e2e")));
  ({ app, page } = await launch({ page: "list", args: ["--test-memory-keychain"], env: { PLAYER_BACKEND_ORIGIN: origin } }));
  closed = false;
  app.on("close", () => void (closed = true));
  await app.evaluate(({ app: electron, shell, powerSaveBlocker, BrowserWindow }, file) => {
    shell.openExternal = async () => undefined;
    // Kept anonymous: the bundled test code has no `__name` helper inside the app.
    const fs = process.mainModule!.require("node:fs") as typeof import("node:fs");
    const notes = [(s: string) => fs.appendFileSync(file, `${s}\n`)];
    const note = notes[0]!;
    const { start, stop } = powerSaveBlocker;
    const wrapped = [(type: "prevent-display-sleep") => { const id = start.call(powerSaveBlocker, type); note("start"); return id; }, (id: number) => { stop.call(powerSaveBlocker, id); note("stop"); }];
    powerSaveBlocker.start = wrapped[0] as typeof start;
    powerSaveBlocker.stop = wrapped[1] as typeof stop;
    // Registered after the app's own listeners, so each marker comes after whatever the app did on that event.
    electron.on("will-quit", () => note("will-quit"));
    BrowserWindow.getAllWindows()[0]!.on("closed", () => note("presenter-closed"));
  }, logFile);
  await page.waitForSelector('#app[data-body="not-paired"]');
  await page.locator('[data-action="pair"]').first().click();
  await page.waitForSelector(`#list [data-id="${ID_A}"]`, { timeout: 30_000 });
  await page.locator('footer [data-action="start"]').click();
  await onPage(page, "presenter.html");
  await theRoom(app);
  await within(10_000, "the start command", page.evaluate(() => (window as unknown as { player: { command(c: unknown): Promise<unknown> } }).player.command({ type: "start" })));
  await waitFor(async () => lines().includes("start"), 10_000, "the blocker to start with the running class");
}, T);
afterEach(async () => {
  if (!closed) await closeApp(app);
  server?.closeAllConnections();
  server?.close();
}, T);

test("closing the presenter window releases the blocker, before the application quits", T, async () => {
  assert.deepEqual(lines(), ["start"], "held while the class runs");
  const gone = new Promise<void>((r) => app!.once("close", () => r()));
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().endsWith("/dist/room.html"))?.close());
  await within(30_000, "the app to quit", gone);
  const seen = lines();
  assert.ok(seen.indexOf("stop") !== -1, `released: ${seen.join(",")}`);
  assert.ok(seen.indexOf("stop") < seen.indexOf("presenter-closed"), `released by the presenter's closed, not later by quit: ${seen.join(",")}`);
  // (A late snapshot of the still-running class takes the blocker again after the window is gone, and the quit lets it go: so the
  // count is not "once", but every start has its stop by the end.)
  assert.equal(seen.filter((l) => l === "start").length, seen.filter((l) => l === "stop").length, `balanced: ${seen.join(",")}`);
});

test("will-quit releases the blocker while the presenter is still open", T, async () => {
  assert.deepEqual(lines(), ["start"], "held while the class runs");
  // The signal itself, with the presenter and the room still open: the release can only come from the will-quit handler.
  // Kept anonymous: the bundled test code has no `__name` helper inside the app.
  await app!.evaluate(({ app: electron }) => { electron.emit("will-quit", { preventDefault: [() => undefined][0] }); });
  await waitFor(async () => lines().includes("will-quit"), 10_000, "the will-quit signal to be handled");
  assert.deepEqual(lines(), ["start", "stop", "will-quit"]);
});
