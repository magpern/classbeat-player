// The phone's class views and their fonts (issue #1176): the companion (/control) and the rider page
// (/j) decide by measuring which next rows fit. A font that arrives after that measurement changes
// the room the text takes, so the views fit again (companion/render/font-refit.ts). Each case holds,
// refuses or breaks the font requests on a fake site, with no network. The fallback face is set to a
// monospace one, wider than the product's faces, so the two decisions differ on any computer.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { FontAnswer } from "../lib/companion-fake.ts";
import { examples, SECRET43 } from "../lib/live-examples.ts";
import { openRider } from "../lib/rider-fake.ts";
import { IN, RUN, inClass } from "../lib/rider-stages.ts";
import { connect } from "../lib/rider-sensor-stages.ts";
import { STRAP, drop } from "../lib/sensor-fake.ts";

const FALLBACK = ':root { --face-text: "Atkinson Hyperlegible", monospace; --face-number: "Big Shoulders Display", monospace; }';

type State = Record<string, unknown>;
const long = (words: string, n: number): string => words.repeat(Math.ceil(n / words.length)).slice(0, n).trimEnd().padEnd(n, "x");
const ANNOUNCED = examples("companion-state", "valid").find((e) => e.name.endsWith("/resync-announced.json"))?.value as State;
const zone = (number: number) => ({ number, name: long("Sustained threshold climb with standing surges ", 80) });
/** A paused class with a notice, three next rows and a cue: nothing on it changes by itself, so nothing else fits it again. */
const PAUSED: State = {
  ...ANNOUNCED,
  status: "paused",
  allowed: ["resume", "skip"],
  now: { index: 4, zone: zone(4), cue: long("Stay seated, push through the climb and keep the cadence ", 56), remainingMs: 46000 },
  next: [800000, 860000, 980000].map((startMs, k) => ({ startMs, lengthMs: 60000, zone: zone([2, 5, 7][k]), cue: "Recover" })),
};

interface Open {
  readonly font?: () => Promise<FontAnswer>;
}
interface View {
  readonly page: Page;
  close(): Promise<void>;
}

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const companion = async (o: Open): Promise<View> => {
  const f = await openCompanion(browser, { width: 360, height: 640, stored: `cbp_ctl_${SECRET43}`, css: FALLBACK, ...o });
  for (let i = 0; i < 300 && !f.live.sent.length; i++) await f.page.waitForTimeout(20);
  f.live.send(PAUSED);
  await f.page.waitForSelector(".run .coming");
  return { page: f.page, close: () => f.context.close() };
};

/** A lost sensor's plate over the class: it stays as it is until the rider acts. */
const rider = async (o: Open): Promise<View> => {
  const f = await openRider(browser, { width: 360, height: 728, clock: true, css: FALLBACK, ...IN, ...o });
  await inClass(RUN)(f);
  await connect(STRAP)(f);
  await drop(f.page, STRAP.id);
  await f.page.clock.runFor(300);
  await f.page.waitForSelector(".splate");
  return { page: f.page, close: () => f.context.close() };
};

/** What the fitting decided: the rows given way. */
const decision = (page: Page): Promise<string> =>
  page.evaluate(() => `${document.querySelector(".run")?.className} | ${document.querySelector(".coming")?.className} | ${document.querySelectorAll(".coming > .next.cut").length} cut`);
/** The same page fitted afresh, as a turn of the phone would. */
const afresh = async (page: Page): Promise<string> => {
  await page.evaluate(() => void dispatchEvent(new Event("resize")));
  return decision(page);
};
const faces = (page: Page): Promise<string[]> => page.evaluate(() => [...document.fonts].map((f) => f.status));
/** Every font request has ended, one way or the other, and the page has had time to fit (real time: the rider's clock is paused). */
const fontsDone = async (page: Page): Promise<void> => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(150);
};
/** The zone and the clock are on the page. */
const atOnce = async (page: Page): Promise<void> => {
  assert.equal(await page.locator(".run .gel-num").isVisible(), true, "no zone");
  assert.equal(await page.locator(".run .count").isVisible(), true, "no clock");
};

function gate(): { wait: () => Promise<FontAnswer>; release: () => void } {
  let release!: () => void;
  const open = new Promise<FontAnswer>((r) => (release = () => r("serve")));
  return { wait: () => open, release };
}

for (const [name, open] of [["companion", companion], ["rider", rider]] as const) {
  describe(`the ${name} page and its fonts`, () => {
    it("slow fonts: the view is there at once, and fits again when they arrive", async () => {
      const first = await open({});
      await fontsDone(first.page);
      const right = await decision(first.page);
      await first.close();

      const g = gate();
      const v = await open({ font: g.wait });
      await atOnce(v.page);
      assert.ok((await faces(v.page)).includes("loading"), "no font was held");
      const early = await decision(v.page);
      assert.notEqual(early, right, "the fallback face gave the same decision: the case shows nothing");
      g.release();
      await fontsDone(v.page);
      assert.equal(await decision(v.page), right);
      assert.equal(await afresh(v.page), right);
      await v.close();
    });

    for (const [how, font] of [
      ["missing", async (): Promise<FontAnswer> => "missing"],
      ["damaged", async (): Promise<FontAnswer> => "damaged"],
      ["never answered", (): Promise<FontAnswer> => new Promise(() => undefined)],
    ] as const) {
      it(`fonts ${how}: the view is there, fitted to the face on the screen`, async () => {
        const v = await open({ font });
        await atOnce(v.page);
        if (how !== "never answered") await fontsDone(v.page);
        const statuses = await faces(v.page);
        assert.ok(!statuses.includes("loaded"), statuses.join());
        assert.ok(statuses.includes(how === "never answered" ? "loading" : "error"), statuses.join());
        const shown = await decision(v.page);
        assert.equal(await afresh(v.page), shown);
        await v.close();
      });
    }
  });
}
