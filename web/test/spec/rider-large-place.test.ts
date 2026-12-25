// A page of the rider that is scrolled keeps its place when it changes (issue #1363; docs/design/
// rider.md, "Large text"): the key under a finger stays under it and its press counts, and with no
// press what is read stays where it is. In both ways the page changes: written in its place, as the
// sensors sheet is and every page of the phone apps, and put on the screen anew, as the browser
// page's forms are. On the fake site and live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { riderText } from "../lib/rider-large-text.ts";
import { another, connect, press, tick } from "../lib/rider-sensor-stages.ts";
import { CLASS_SIZES, IN, RUN, inClass } from "../lib/rider-stages.ts";
import { BIKE, STRAP, drop } from "../lib/sensor-fake.ts";
import { observed } from "../lib/text-size.ts";

const TEXT = [130, 150, 200] as const;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

/** Joined, with the text at `percent`, and `stage` on the screen. */
async function openAt(width: number, height: number, percent: number, stage: (f: RiderFake) => Promise<void>): Promise<RiderFake> {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
  await inClass(RUN)(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  await riderText(f.page, percent);
  await stage(f);
  await observed(f.page);
  return f;
}
const sheet = async (f: RiderFake): Promise<void> => {
  await connect(STRAP)(f);
  await another(BIKE)(f);
  await press("sensors")(f);
};
const scrolled = (f: RiderFake): Promise<number> => f.page.evaluate(() => scrollY);
/** How far the page can go down. */
const room = (f: RiderFake): Promise<number> => f.page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight);
async function goTo(f: RiderFake, to: number): Promise<void> {
  await f.page.evaluate((y) => scrollTo(0, y), to);
  await observed(f.page);
}
const top = (f: RiderFake, sel: string): Promise<number> => f.page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top, sel);
async function stays(f: RiderFake, sel: string, was: number, what: string): Promise<void> {
  await observed(f.page);
  const now = await top(f, sel);
  assert.ok(Math.abs(now - was) <= 1, `${what}: ${sel} went from ${was.toFixed(1)} to ${now.toFixed(1)}, scrolled to ${await scrolled(f)} of ${await room(f)}`);
}
async function down(f: RiderFake, sel: string): Promise<void> {
  const b = (await f.page.locator(sel).boundingBox())!;
  await f.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await f.page.mouse.down();
}
const DONE = "[data-action=done]";
const FIRST = `#rider-sensor-${STRAP.id}`;
const LAST = `#rider-sensor-${BIKE.id}`;
const lost = async (f: RiderFake, id: string): Promise<void> => {
  await drop(f.page, id);
  await tick()(f);
  await f.page.waitForSelector("[data-action=reconnect_sensor]");
};

describe("a scrolled page of the rider that changes", () => {
  for (const [width, height] of CLASS_SIZES) {
    for (const percent of TEXT) {
      const at = `${width} x ${height}, ${percent} %`;
      it(`${at}: Done stays under the finger while a sensor is lost, and the press counts`, async () => {
        const f = await openAt(width, height, percent, sheet);
        const end = await room(f);
        if (percent === 200) assert.ok(end > 100, `the sheet scrolls by ${end} px: the case shows nothing`);
        await goTo(f, end);
        const was = await top(f, DONE);
        await down(f, DONE);
        await lost(f, STRAP.id);
        await stays(f, DONE, was, "lost");
        await f.page.mouse.up();
        await f.page.waitForSelector(".run", { timeout: 5000 });
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });

      it(`${at}: with no press, the first text on the screen stays there`, async () => {
        const f = await openAt(width, height, percent, sheet);
        for (const [part, id] of [[0.5, STRAP.id], [1, BIKE.id]] as const) {
          await goTo(f, (await room(f)) * part);
          const was = await f.page.evaluate(() => {
            const all = [...document.querySelectorAll("main [data-tier]")];
            const n = all.findIndex((e) => e.getBoundingClientRect().top >= 0);
            return { n, top: all[n].getBoundingClientRect().top };
          });
          const went = await scrolled(f);
          await lost(f, id);
          await observed(f.page);
          const now = await f.page.evaluate((n) => document.querySelectorAll("main [data-tier]")[n].getBoundingClientRect().top, was.n);
          // A page that is shorter now can end above that place.
          if (went > 0 && (await scrolled(f)) < (await room(f)) - 1) assert.ok(Math.abs(now - was.top) <= 1, `text ${was.n} went from ${was.top} to ${now}`);
          else assert.ok(now >= was.top - 1, `text ${was.n} went up from ${was.top} to ${now}`);
        }
        await f.context.close();
      });

      it(`${at}: the key that finds a sensor again stays where it was pressed`, async () => {
        const f = await openAt(width, height, percent, sheet);
        await lost(f, STRAP.id);
        await observed(f.page);
        const y = (await scrolled(f)) + (await top(f, FIRST)) - 20;
        await goTo(f, Math.max(0, y));
        const was = await top(f, FIRST);
        await down(f, FIRST);
        await f.page.mouse.up();
        await tick()(f);
        await f.page.waitForSelector("[data-action=reconnect_sensor]", { state: "detached" });
        await observed(f.page);
        // Its row goes to the end of the list, and the page can end above the place it was pressed at.
        if ((await scrolled(f)) < (await room(f)) - 1) await stays(f, FIRST, was, "found");
        else assert.ok((await top(f, FIRST)) >= was - 1, `found: ${FIRST} went up from ${was} to ${await top(f, FIRST)}`);
        await f.context.close();
      });

      it(`${at}: Remember stays under the thumb that presses it`, async () => {
        const f = await openAt(width, height, percent, press("my_numbers"));
        const KEY = "[data-action=remember]";
        for (const state of ["true", "false", "true"]) {
          await goTo(f, await room(f));
          const was = await top(f, KEY);
          await down(f, KEY);
          await f.page.mouse.up();
          await f.page.waitForSelector(`${KEY}[aria-checked=${state}]`);
          await stays(f, KEY, was, `Remember is ${state}`);
        }
        await f.context.close();
      });

      it(`${at}: a page written in its place, as the phone apps do it, stays where it was scrolled to`, async () => {
        for (const [what, stage, key] of [["the sheet", sheet, DONE], ["My numbers", press("my_numbers"), DONE]] as const) {
          const f = await openAt(width, height, percent, stage);
          await goTo(f, await room(f));
          const [was, went] = [await top(f, key), await scrolled(f)];
          // The new page is the one of the builder, without what the fitting put on.
          await f.page.evaluate(() => {
            const main = document.querySelector("main")!;
            main.classList.remove("large");
            main.querySelector(".devs")?.classList.remove("under");
            for (const e of [main, ...main.querySelectorAll("[data-tier][style]")]) e.removeAttribute("style");
          });
          await stays(f, key, was, what);
          assert.equal(await scrolled(f), went, what);
          await f.context.close();
        }
      });
    }
  }

  it("a key that is partly over the top edge stays under the finger while it gets higher itself", async () => {
    const f = await openAt(640, 360, 200, sheet);
    await goTo(f, (await scrolled(f)) + (await top(f, FIRST)) + 24);
    const was = await top(f, FIRST);
    assert.ok(Math.abs(was + 24) <= 1, `the key is at ${was}: the case shows nothing`);
    const b = (await f.page.locator(FIRST).boundingBox())!;
    await f.page.mouse.move(b.x + b.width / 2, 8);
    await f.page.mouse.down();
    await f.page.evaluate((s) => void (document.querySelector<HTMLElement>(s)!.style.paddingBottom = "60px"), FIRST);
    await stays(f, FIRST, was, "higher");
    assert.ok((await f.page.locator(FIRST).boundingBox())!.height > b.height + 20, "the key is no higher: the case shows nothing");
    await f.context.close();
  });

  it("a page that gets shorter keeps nothing of the height of the one before it", async () => {
    const f = await openAt(390, 844, 200, sheet);
    /** What is under the last key, up to the page's end. */
    const under = (): Promise<number> => f.page.evaluate(() => document.scrollingElement!.scrollHeight - scrollY - document.querySelector(".act")!.lastElementChild!.getBoundingClientRect().bottom);
    const [foot, high] = [await under(), await room(f)];
    await goTo(f, await room(f));
    await f.page.click(LAST);
    await tick()(f);
    await f.page.waitForSelector(LAST, { state: "detached" });
    await observed(f.page);
    assert.ok((await room(f)) < high - 20, "the page is not shorter: the case shows nothing");
    assert.ok(Math.abs((await under()) - foot) <= 1, `${await under()} px under the last key, ${foot} before`);
    assert.equal(await f.page.evaluate(() => document.querySelector("main")!.style.minHeight), "");
    await press("done")(f);
    await f.page.waitForSelector(".run");
    assert.deepEqual([await scrolled(f), await room(f)], [0, 0], "the class view is scrolled");
    await f.context.close();
  });
});
