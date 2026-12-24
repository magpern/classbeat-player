// The shots' browser can fail a test (issue #1332; test/offline-browser.ts): a name that leaves the
// machine is refused before anything is sent, and closing fails with it.
import assert from "node:assert/strict";
import { it } from "node:test";
import { launchChrome } from "./page.ts";

it("fails the close with the name a page asked for", async (t) => {
  const browser = await launchChrome();
  // Closed at the end too, so that a failed case cannot leave the browser holding the process open.
  t.after(() => browser.close().catch(() => undefined));
  const page = await browser.newPage();
  await assert.rejects(page.goto("https://outside.test/a"), /ERR_NAME_NOT_RESOLVED/);
  await assert.rejects(browser.close(), /asked outside the machine: .*outside\.test\/a/);
});
