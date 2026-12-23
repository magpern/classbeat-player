// The rider page and the room screen fit their text again when the text size changes (issue #1275).
// Android's web view takes the system's text size while the page runs and no `resize` tells of it
// (test/lib/text-size.ts), so what was fitted would stay as it was until the next redraw. The views
// notice it by themselves (room/text-refit.ts). "Right" is what a fit made afresh decides, asked for
// with an event each page already answers. Nothing here waits for a time.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { harnessUrl, launch } from "../lib/browser.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { IN, RUN, inClass } from "../lib/rider-stages.ts";
import { connect } from "../lib/rider-sensor-stages.ts";
import { STRAP, drop } from "../lib/sensor-fake.ts";
import { observed, textSize } from "../lib/text-size.ts";

let browser: Browser;
let offline: Browser;
before(async () => {
  browser = await launch();
  offline = await launchOffline();
});
after(async () => {
  await browser.close();
  await offline.close();
});

/** How often the elements `selector` finds were fitted: a fit writes their classes, changed or not. */
const countFits = (page: Page, selector: string): Promise<void> =>
  page.evaluate((s) => {
    const w = globalThis as unknown as { __fits: number; __watch?: MutationObserver };
    w.__fits = 0;
    w.__watch?.disconnect();
    w.__watch = new MutationObserver((records) => void (w.__fits += records.length));
    w.__watch.observe(document.querySelector(s)!, { attributes: true, attributeFilter: ["class"] });
  }, selector);
const fits = async (page: Page): Promise<number> => {
  await observed(page);
  return page.evaluate(() => (globalThis as unknown as { __fits: number }).__fits);
};
/** The same page fitted afresh, as a font load would. */
const afresh = async (page: Page, read: (page: Page) => Promise<string>): Promise<string> => {
  await page.evaluate(() => void document.fonts.dispatchEvent(new Event("loadingdone")));
  return read(page);
};

/** A lost sensor's plate over the class, which nothing redraws until the rider acts. */
const rider = async (): Promise<RiderFake> => {
  const f = await openRider(offline, { width: 360, height: 728, clock: true, mobile: true, ...IN });
  await inClass(RUN)(f);
  await connect(STRAP)(f);
  await drop(f.page, STRAP.id);
  await f.page.clock.runFor(300);
  await f.page.waitForSelector(".splate");
  await f.page.evaluate(() => document.fonts.ready);
  await observed(f.page);
  return f;
};
const nextRows = (page: Page): Promise<string> => page.evaluate(() => document.querySelector(".coming")!.className);

describe("the rider page and the text size", () => {
  it("a larger and then a smaller text: the next rows fit again at once", async () => {
    const f = await rider();
    const ordinary = await nextRows(f.page);
    await textSize(f.page, 130);
    const larger = await nextRows(f.page);
    assert.equal(larger, await afresh(f.page, nextRows), "stale after the change");
    assert.notEqual(larger, ordinary, "the larger text gave the same decision: the case shows nothing");
    await textSize(f.page, 100);
    assert.equal(await nextRows(f.page), ordinary);
    assert.deepEqual(f.errors, []);
    await f.context.close();
  });

  it("nothing is fitted while nothing changes, and a change is followed once", async () => {
    const f = await rider();
    await countFits(f.page, ".coming");
    assert.equal(await fits(f.page), 0);
    await textSize(f.page, 130);
    const once = await fits(f.page);
    assert.ok(once > 0, "not fitted");
    assert.equal(await fits(f.page), once, "fitting goes on");
    await f.context.close();
  });

  it("a replaced view stops watching the text size", async () => {
    const f = await rider();
    await f.page.evaluate(() => {
      const w = globalThis as unknown as { __left: number };
      w.__left = 0;
      const disconnect = ResizeObserver.prototype.disconnect;
      ResizeObserver.prototype.disconnect = function (this: ResizeObserver) {
        w.__left++;
        disconnect.call(this);
      };
    });
    await f.page.click("[data-action=my_numbers]");
    await f.page.waitForSelector(".run", { state: "detached" });
    assert.equal(await f.page.evaluate(() => (globalThis as unknown as { __left: number }).__left), 1);
    assert.deepEqual(f.errors, []);
    await f.context.close();
  });
});

const room = async (fixture: string, width: number, height: number): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: true });
  await context.addInitScript("globalThis.__name = (f) => f;");
  const page = await context.newPage();
  await page.goto(harnessUrl(fixture));
  await page.evaluate(() => document.fonts.ready);
  await observed(page);
  return page;
};
/** What the fitting decided for the title, the cue and the zone name. */
const fitted = (page: Page): Promise<string> =>
  page.evaluate(() =>
    [".intro h1", ".cue", ".gel-name"]
      .map((s) => {
        const e = document.querySelector<HTMLElement>(`.room ${s}`);
        return e ? `${s} ${e.className} ${e.dataset.lines ?? ""} ${e.dataset.clamp ?? ""}` : "";
      })
      .join(" | "),
  );

describe("the room screen and the text size", () => {
  for (const [what, fixture, width, height] of [
    ["the cue and the zone name", "worst-wide", 844, 390],
    ["the title", "before-start", 1024, 768],
  ] as const) {
    it(`a larger and then a smaller text: ${what} fit again at once`, async () => {
      const page = await room(fixture, width, height);
      const ordinary = await fitted(page);
      await textSize(page, 130);
      const larger = await fitted(page);
      assert.equal(larger, await afresh(page, fitted), "stale after the change");
      assert.notEqual(larger, ordinary, "the larger text gave the same decision: the case shows nothing");
      await textSize(page, 100);
      assert.equal(await fitted(page), ordinary);
      await page.context().close();
    });
  }

  it("nothing is fitted while nothing changes, and a change is followed once", async () => {
    const page = await room("worst-wide", 844, 390);
    await countFits(page, ".cue");
    assert.equal(await fits(page), 0);
    await textSize(page, 130);
    const once = await fits(page);
    assert.ok(once > 0, "not fitted");
    assert.equal(await fits(page), once, "fitting goes on");
    await page.context().close();
  });
});
