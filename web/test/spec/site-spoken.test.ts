// What the website tells a screen reader, in the browser (docs/design/site.md, "What a screen reader
// is told"; issue #1295): the one live region, which stays through every page, and that no plate,
// note, working line or count is a live region of its own. The order and the times are the pure
// rule's table (test/unit/site-spoken.test.ts). On the fake backend and Playwright's clock.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { launch } from "../lib/browser.ts";
import { CLASS_ID, classReply, library, listReply } from "../lib/class-states.ts";
import { heard, listen, liveRegions } from "../lib/heard.ts";
import { openSite } from "../lib/site-fake.ts";
import type { FakeSite, Passkey, Script } from "../lib/site-fake.ts";
import { PASSKEYS_LISTED, TEN } from "../lib/site-account-states.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const run = (site: FakeSite, ms: number): Promise<void> => site.page.clock.runFor(ms);
const press = (site: FakeSite, name: string): Promise<void> => site.page.getByRole("button", { name, exact: true }).click();

it("says nothing for what a page opens on, then the count as it is typed", async () => {
  const site = await openSite(browser, "/classes", { width: 390, height: 844, clock: true, script: { "GET classes": listReply(library()) } });
  await site.page.waitForSelector(".rows .row");
  await listen(site.page);
  await run(site, 2000);
  assert.deepEqual([await heard(site.page), await liveRegions(site.page)], [[], ["spoken"]]);
  await site.page.fill("input[name=filter]", "recovery");
  await run(site, 5000);
  await site.page.fill("input[name=filter]", "zzz");
  await run(site, 5000);
  assert.deepEqual(await heard(site.page), ["1 of 12 classes", "No class has that in its title"]);
  await site.context.close();
});

it("says a failed deletion once each time, and the note after a deletion once", async () => {
  const site = await openSite(browser, `/classes/${CLASS_ID}`, {
    width: 390,
    height: 844,
    clock: true,
    script: {
      [`GET classes/${CLASS_ID}`]: classReply(),
      [`DELETE classes/${CLASS_ID}`]: [{ status: 500, body: { error: "internal" } }, { status: 500, body: { error: "internal" } }, { status: 204 }],
      "GET classes": listReply(library().slice(1)),
    },
  });
  await site.page.waitForSelector(".zrow");
  await listen(site.page);
  await press(site, "Delete class");
  const FAILED = "That did not work, and it was not your doing. Try again in a moment. If you were changing something, check that it happened before you repeat it.";
  for (const again of ["Delete class", "Try again"]) {
    await press(site, again);
    await site.page.waitForSelector(".class-panel .plate");
    await run(site, 12_000);
    assert.deepEqual((await heard(site.page)).filter((w) => w !== "Deleting the class…"), [FAILED]);
  }
  await press(site, "Try again");
  await site.page.waitForSelector("main .note");
  await run(site, 12_000);
  assert.deepEqual((await heard(site.page)).filter((w) => !w.endsWith("…")), ["Deleted “Monday morning endurance”. Your devices remove it the next time they sync"]);
  assert.deepEqual(await liveRegions(site.page), ["spoken"]);
  await site.context.close();
});

const open = (path: string, script: Script, passkey?: Passkey): Promise<FakeSite> => openSite(browser, path, { width: 390, height: 844, clock: true, script, passkey });

it("says nothing for the line a page opens on, though it stands", async () => {
  const site = await open("/classes", { "GET classes": { status: 200, hold: true } });
  await site.page.waitForSelector("main .status");
  await run(site, 3000);
  assert.equal(await site.page.locator("#spoken").textContent(), "");
  await site.context.close();
});

it("does not say a plate or the limit note again when the page is only drawn again", async () => {
  const limit = await open("/account/passkeys", { "GET passkeys": { status: 200, body: { passkeys: TEN, can_add: true } } });
  await limit.page.waitForSelector(".note");
  await listen(limit.page);
  await run(limit, 6000);
  assert.equal((await heard(limit.page)).length, 1, "once, as it first applies");
  for (const [name, back] of [["Rename", "Cancel"], ["Remove", "Keep it"]] as const) {
    await limit.page.getByRole("button", { name, exact: true }).first().click();
    await run(limit, 6000);
    await press(limit, back);
    await run(limit, 6000);
  }
  assert.deepEqual(await heard(limit.page), [], "standing");
  await limit.context.close();
});

it("says a failed add once, not again as the form is drawn again, and again for a second failure", async () => {
  const site = await open("/account/passkeys", { ...PASSKEYS_LISTED, "POST passkeys/options": { status: 500, body: { error: "internal" } } });
  await site.page.waitForSelector(".ac-item");
  await listen(site.page);
  const add = async (name: string): Promise<void> => {
    await site.page.fill("input[name=name]", name);
    await press(site, "Add passkey");
    await run(site, 12_000);
  };
  const failures = async (): Promise<number> => (await heard(site.page)).filter((w) => w.startsWith("That did not work")).length;
  await press(site, "Add a passkey");
  await add("Tablet");
  assert.equal(await failures(), 1);
  await add("");
  await press(site, "Cancel");
  await run(site, 12_000);
  assert.equal(await failures(), 0, "the same plate, drawn again");
  await press(site, "Add a passkey");
  await add("Tablet");
  assert.equal(await failures(), 1, "a second failure");
  await add("Tablet");
  assert.equal(await failures(), 1, "and a third, the same way");
  await site.context.close();
});
