// The scene tools' Chrome can fail a run (issue #1345; player/app/test/offline-browser.ts): a name that
// leaves the machine is refused before anything is sent, and closing fails with it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { launchChrome } from "../tools/chrome.ts";

const outside = /asked outside the machine: .*outside\.test/;

test("fails the close of a page, and of the browser, with the name it asked for", async () => {
  const browser = await launchChrome();
  try {
    const page = await browser.newPage();
    await assert.rejects(page.goto("https://outside.test/a"), /ERR_NAME_NOT_RESOLVED/);
    await assert.rejects(page.close(), outside);
    const context = await browser.newContext();
    await assert.rejects((await context.newPage()).goto("https://outside.test/b"), /ERR_NAME_NOT_RESOLVED/);
    await assert.rejects(browser.close(), outside);
  } finally {
    await browser.close().catch(() => undefined);
  }
});
