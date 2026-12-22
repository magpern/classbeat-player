// The computer is paired to another account while a class of the earlier one is open and not started
// (#1139): the class closes, the room window with it, and the class list comes back, as after End class.
// Built app, fake backend on loopback, no network.
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { BOB_ID } from "../unit/pairing-tokens.ts";
import { document as classDocument, ID_A } from "../unit/sync-fixtures.ts";
import { closeApp, launch } from "./launch.ts";
import { holder, startBackend } from "./room-backend.ts";
import { onPage, openClassFile, theRoom, waitFor, windowCount } from "./room-helpers.ts";

const T = { timeout: 60_000 };
let who = holder(classDocument("Account change"));
let server: Server;
let app: ElectronApplication;
let page: Page;

before(async () => {
  let origin: string;
  ({ server, origin } = await startBackend(() => who));
  ({ app, page } = await launch({ page: "list", args: ["--test-memory-keychain"], env: { PLAYER_BACKEND_ORIGIN: origin } }));
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => undefined;
  });
}, T);
after(async () => {
  await closeApp(app);
  server?.closeAllConnections();
  server?.close();
}, T);

/** With PLAYER_E2E_SCREENSHOTS set to a folder, the state is saved there for the design review. */
const shot = async (name: string): Promise<void> => {
  const dir = process.env.PLAYER_E2E_SCREENSHOTS;
  if (dir) await page.screenshot({ path: join(dir, `account-change-${name}.png`) });
};
const pairFromPresenter = async (): Promise<void> => {
  await page.locator("#unpair").click();
  await page.locator("#pair").click();
};

test("paired to another account with the earlier one's class not started: it closes and the class list comes back", T, async () => {
  await page.locator('[data-action="pair"]').first().click();
  await page.waitForSelector(`#list [data-id="${ID_A}"]`, { timeout: 30_000 });
  await page.locator('footer [data-action="start"]').click();
  await onPage(page, "presenter.html");
  await theRoom(app);
  await shot("before");
  who = holder(null, BOB_ID);
  await pairFromPresenter();
  await onPage(page, "classlist.html");
  await waitFor(async () => (await windowCount(app)) === 1, 10_000, "the room window to close with the class");
  await page.waitForSelector("#app:not([data-body='not-paired'])");
  assert.equal(await page.locator(`#list [data-id="${ID_A}"]`).count(), 0, "nothing of the earlier account is listed");
  assert.equal(await page.locator('footer [data-action="back"]').count(), 0, "there is no class to go back to");
  await shot("after");
});

test("a class from a file is nobody's: it stays open when the account changes", T, async () => {
  await openClassFile(app);
  await onPage(page, "presenter.html");
  await theRoom(app);
  who = holder(null);
  await pairFromPresenter();
  await page.waitForFunction(() => document.querySelector("#pairing-status")?.textContent?.startsWith("Paired with"), undefined, { timeout: 30_000 });
  assert.ok(page.url().endsWith("/presenter.html"));
  assert.equal(await windowCount(app), 2);
});
