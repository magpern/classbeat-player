// The shots' browser can fail a test (issue #1332; player/app/test/offline-browser.ts), and the test
// process itself is under the network guard (../netguard-preload.ts): a name that leaves the machine is
// refused before anything is sent.
import assert from "node:assert/strict";
import { lookup } from "node:dns";
import { it } from "node:test";
import { takeRefusals } from "../../../app/test/unit/netguard.ts";
import { launchChrome } from "./phone-page.ts";

it("fails the close with the name a page asked for", async (t) => {
  const browser = await launchChrome();
  // Closed at the end too, so that a failed case cannot leave the browser holding the process open.
  t.after(() => browser.close().catch(() => undefined));
  const page = await browser.newPage();
  await assert.rejects(page.goto("https://outside.test/a"), /ERR_NAME_NOT_RESOLVED/);
  await assert.rejects(browser.close(), /asked outside the machine: .*outside\.test\/a/);
});

it("refuses a name asked by the test process", () => {
  assert.throws(() => lookup("outside.test", () => undefined), /netguard: a name lookup \(outside\.test\)/);
  assert.deepEqual(takeRefusals(), ["a name lookup (outside.test)"]); // made on purpose
});
