// What the web player page (/play) tells a screen reader (docs/design/site.md, "What a screen reader
// is told"; issue #1295): the site's one live region, there from the start and through the room
// screen and back. On the fake backend and Playwright's clock.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { heard, listen, liveRegions } from "../lib/heard.ts";
import { CLASS_ID, classScript, openPlay } from "../lib/play-fake.ts";
import { BASE_DOC, opened } from "../lib/play-states.ts";
import { launchOffline } from "../lib/site-fake.ts";
import type { FakeSite, Script } from "../lib/site-fake.ts";

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser?.close();
});

const open = async (script: Script, ready: string): Promise<FakeSite> => {
  const site = await openPlay(browser, { width: 1280, height: 720, script });
  await site.page.waitForSelector(ready);
  return site;
};

it("says a failure of the class list, and again when the second try fails", async () => {
  const site = await open({ "GET classes": [{ status: 200, hold: true }] }, "main .status");
  assert.deepEqual(await liveRegions(site.page), ["spoken"]);
  await site.context.close();
  const failing = await open({ "GET classes": { status: 500, body: { error: "internal" } } }, ".plate");
  await listen(failing.page);
  await failing.page.clock.runFor(12_000);
  await failing.page.getByRole("button", { name: "Try again" }).click();
  await failing.page.waitForSelector(".plate");
  await failing.page.clock.runFor(12_000);
  const said = (await heard(failing.page)).filter((w) => w.startsWith("That did not work"));
  assert.equal(said.length, 2, "the plate as the page first showed it, and the second failure");
  assert.deepEqual(await liveRegions(failing.page), ["spoken"]);
  await failing.context.close();
});

it("keeps the region on the room screen and after going back", async () => {
  const site = await openPlay(browser, { width: 1280, height: 720, script: classScript(BASE_DOC) });
  await site.page.waitForSelector(`.rows .row`);
  await listen(site.page);
  await site.page.click(`.rows .row a`);
  await opened(site.page);
  assert.deepEqual(await liveRegions(site.page), ["spoken"], "on the room screen");
  await site.page.goBack();
  await site.page.waitForSelector(".controls", { state: "detached" });
  await site.page.waitForSelector(`.rows .row`);
  assert.deepEqual(await liveRegions(site.page), ["spoken"], "after going back");
  // The recorder watches the region it began with: it says so if that one was taken out.
  assert.equal((await heard(site.page)).includes("the region left the document"), false);
  await site.context.close();
});
