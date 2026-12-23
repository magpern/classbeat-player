// "Pair again" on the phone's instructor list (issue #1132) in headless Chrome, on the bridge stand-in:
// once the phone is paired again it is synced and the list is read anew, in that order, so the read says
// "Syncing" and another account's empty list does not stay on it; when nothing was paired there is no sync. No device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { buildSite, launchChrome, openPhonePage } from "./phone-page.ts";

const ALPHA = { id: "00000000-0000-4000-8000-000000000001", title: "Alpha of A", minutes: 45, songs: 11 };
const BRAVO = { id: "00000000-0000-4000-8000-000000000002", title: "Bravo of B", minutes: 50, songs: 12 };

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

/** Presses "Pair again" on an expired list; [result] is the native screen's answer. Returns the calls after it and the page's rows. */
async function pairAgain(result: string): Promise<{ calls: unknown[]; text: string }> {
  const expired = { classes: [ALPHA], status: "expired" };
  const p = await openPhonePage(browser, site.dir, "instructor.html", [390, 844], { listClasses: expired, syncNow: expired, pairAgain: { result } });
  try {
    const key = p.page.getByRole("button", { name: "Pair again" });
    await key.waitFor();
    await p.page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
    const before = (await p.native()).length;
    if (result === "paired") {
      await p.page.evaluate((synced) => {
        Object.assign((window as unknown as { __answers: object }).__answers, { listClasses: { classes: [], status: "syncing" }, syncNow: synced });
        Object.assign(window, { __hold: ["syncNow"] });
      }, { classes: [BRAVO], status: "synced" });
    }
    await key.click();
    await p.page.waitForFunction((n) => (window as unknown as { __native: unknown[][] }).__native.slice(n).some((c) => c[1] === "listClasses"), before);
    if (result === "paired") {
      assert.equal(await p.page.locator(".status [role=status]").textContent(), "Syncing");
      await p.page.evaluate(() => (window as unknown as { __held: (() => void)[] }).__held.forEach((release) => release()));
    }
    // Every answer of the stand-in settles in microtasks: one more turn shows all of them.
    await p.page.evaluate(() => Promise.resolve().then(() => undefined));
    await p.page.evaluate(() => Promise.resolve().then(() => undefined));
    assert.deepEqual(p.errors, []);
    return { calls: (await p.native()).slice(before).map((c) => c[1]), text: await p.page.evaluate(() => document.body.innerText) };
  } finally {
    await p.close();
  }
}

test("paired again: a sync is asked for, then the list is read anew", async () => {
  const { calls, text } = await pairAgain("paired");
  assert.deepEqual(calls, ["pairAgain", "syncNow", "listClasses"]);
  assert.ok(text.includes("Bravo of B"));
  assert.ok(!text.includes("Alpha of A"));
});

test("not paired again: the list stays, and nothing is synced", async () => {
  const { calls, text } = await pairAgain("stayed");
  assert.deepEqual(calls, ["pairAgain", "listClasses"]);
  assert.ok(text.includes("Alpha of A"));
});
