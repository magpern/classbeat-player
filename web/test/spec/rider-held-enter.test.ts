// A held Enter in a field of the rider page is one press (issue #1232): one join, however often the
// form comes back while it is held, and one "Done" in My numbers. On the fake site, the clock paused.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { IN, RUN, inClass } from "../lib/rider-stages.ts";

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser?.close();
});

const h1 = (f: RiderFake): Promise<string | null> => f.page.locator("h1").textContent();
/** Enter stays down: the first press, then what the keyboard repeats. */
const repeats = async (f: RiderFake, n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await f.page.keyboard.down("Enter");
};

it("a held Enter sends one join, also when the form comes back with a plate; the next press sends the next", async () => {
  const f = await openRider(browser, { width: 390, height: 844, clock: true, answers: [{ status: 429 }, { status: 404, body: { error: "cannot_join" } }] });
  await f.page.fill("#rider-nickname", "Anna");
  await f.page.keyboard.down("Enter");
  await f.page.getByRole("alert").waitFor();
  assert.equal(await f.page.evaluate(() => document.activeElement?.id), "rider-nickname", "the repeats reach the field");
  await repeats(f, 5);
  // A join would show "Joining the class" within the press, and the second answer's page after it.
  assert.deepEqual([await h1(f), f.api.length], ["Join the class", 1]);
  await f.page.keyboard.up("Enter");
  await f.page.keyboard.press("Enter");
  await f.page.getByRole("button", { name: "Try again" }).waitFor();
  assert.deepEqual([await h1(f), f.api.length], ["Could not join", 2]);
  assert.deepEqual([f.errors, f.external], [[], []]);
  await f.context.close();
});

it("an Enter held since before the field had the focus joins nothing", async () => {
  const f = await openRider(browser, { width: 390, height: 844, clock: true, ...IN });
  await f.page.fill("#rider-nickname", "Anna");
  await f.page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await f.page.keyboard.down("Enter");
  await f.page.locator("#rider-nickname").focus();
  await repeats(f, 3);
  await f.page.keyboard.up("Enter");
  assert.deepEqual([await h1(f), f.api.length], ["Join the class", 0]);
  await f.context.close();
});

it("in My numbers one Enter is Done, and its repeats are not", async () => {
  const f = await openRider(browser, { width: 390, height: 844, clock: true, ...IN });
  await inClass(RUN)(f);
  await f.page.click("[data-action=my_numbers]");
  await f.page.keyboard.down("Enter");
  assert.equal(await h1(f), "My numbers", "Enter outside a field does nothing");
  await f.page.locator("#rider-ftp").focus();
  await repeats(f, 3);
  assert.equal(await h1(f), "My numbers");
  await f.page.keyboard.up("Enter");
  await f.page.keyboard.press("Enter");
  assert.equal(await f.page.locator("h1").count(), 0, "the class view again");
  await f.context.close();
});
