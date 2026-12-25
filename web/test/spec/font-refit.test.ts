// The phone's class views and their fonts (issue #1176): the companion (/control) and the rider page
// (/j) decide by measuring which next rows fit. A font that arrives after that measurement changes
// the room the text takes, so the views fit again (companion/render/font-refit.ts). Each case holds,
// refuses or breaks the font requests on a fake site, with no network. The fallback face is set to a
// monospace one, wider than the product's faces, so the two decisions differ on any computer.
// Every wait is for a condition: the fonts' own events (test/lib/font-watch.ts).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { FontAnswer } from "../lib/companion-fake.ts";
import type { FontWatch } from "../lib/font-watch.ts";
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
  readonly errors: readonly string[];
  /** Another page takes the class view's place (and, on the rider page, the class view comes back). */
  replace(): Promise<void>;
  back?(): Promise<void>;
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
  const replace = async (): Promise<void> => {
    f.live.send({ v: 1, type: "ended", reason: "host_ended" });
    await f.page.waitForSelector(".run", { state: "detached" });
  };
  return { page: f.page, errors: f.errors, replace, close: () => f.context.close() };
};

/**
 * A lost sensor's plate over the class: it stays as it is until the rider acts. At this size its
 * detail takes a line more in the fallback face, and a next row gives way for it.
 */
const rider = async (o: Open): Promise<View> => {
  const f = await openRider(browser, { width: 430, height: 612, clock: true, css: FALLBACK, ...IN, ...o });
  await inClass(RUN)(f);
  await connect(STRAP)(f);
  await drop(f.page, STRAP.id);
  await f.page.clock.runFor(300);
  await f.page.waitForSelector(".splate");
  // "My numbers" opens a sheet over the class; saving or leaving it builds a new class view.
  const replace = async (): Promise<void> => {
    await f.page.click("[data-action=my_numbers]");
    await f.page.waitForSelector(".run", { state: "detached" });
  };
  const back = async (): Promise<void> => {
    await f.page.click("[data-action=done]");
    await f.page.waitForSelector(".run");
  };
  return { page: f.page, errors: f.errors, replace, back, close: () => f.context.close() };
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
const watch = (page: Page): Promise<{ begun: number; ended: number; listening: number; status: string }> =>
  page.evaluate(() => {
    const w = (globalThis as unknown as { __fonts: FontWatch }).__fonts;
    return { begun: w.begun, ended: w.ended, listening: w.listeners.size, status: document.fonts.status };
  });
/**
 * At least `batches` batches of font loads have ended, one way or the other, and none is under way.
 * The page's listeners run while the event is dispatched, so whoever sees this sees their work. It
 * asks from here, in real time: the rider page's own clock is paused.
 */
const fontsDone = async (page: Page, batches = 1): Promise<void> => {
  for (let i = 0; i < 500; i++) {
    const w = await watch(page);
    if (w.ended >= batches && w.ended === w.begun && w.status === "loaded") return;
    await page.waitForTimeout(20);
  }
  assert.fail(`the fonts did not finish: ${JSON.stringify(await watch(page))}`);
};
/** One more face is loaded, as a face the view first needs later would be. */
const loadAnother = async (page: Page): Promise<void> => {
  const { ended } = await watch(page);
  await page.evaluate(async () => {
    // A file the page serves; the path is the page's own folder (/control, /j).
    const face = new FontFace("Another", `url(${location.pathname}/fonts/atkinson-hyperlegible-latin-400-normal.woff2)`);
    document.fonts.add(face);
    await face.load();
  });
  await fontsDone(page, ended + 1);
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

const never = (): Promise<FontAnswer> => new Promise(() => undefined);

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

    it("a later font load fits the view again", async () => {
      const v = await open({});
      await fontsDone(v.page);
      const right = await decision(v.page);
      // Less room, with no event that fits the view: what it decided is out of date until a font loads.
      await v.page.evaluate(() => void (document.querySelector<HTMLElement>(".run")!.style.height = "470px"));
      assert.equal(await decision(v.page), right);
      await loadAnother(v.page);
      const fitted = await decision(v.page);
      assert.notEqual(fitted, right, "the smaller view gave the same decision: the case shows nothing");
      assert.equal(await afresh(v.page), fitted);
      await v.close();
    });

    it("a replaced view is let go of at once", async () => {
      // No font is ever answered, so no load ends: only the page itself can let go.
      const v = await open({ font: never });
      assert.equal((await watch(v.page)).listening, 1);
      await v.replace();
      assert.equal((await watch(v.page)).listening, 0);
      if (v.back) {
        await v.back();
        assert.equal((await watch(v.page)).listening, 1);
      }
      assert.equal((await watch(v.page)).ended, 0);
      await v.close();
    });

    it("a view taken off the page any other way is let go of at the next load", async () => {
      const v = await open({});
      await fontsDone(v.page);
      await v.page.evaluate(() => document.querySelector(".run")?.remove());
      assert.equal((await watch(v.page)).listening, 1);
      await loadAnother(v.page);
      assert.equal((await watch(v.page)).listening, 0);
      await v.close();
    });

    for (const [how, font] of [
      ["missing", async (): Promise<FontAnswer> => "missing"],
      ["damaged", async (): Promise<FontAnswer> => "damaged"],
      ["never answered", never],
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
        assert.deepEqual(v.errors, []);
        await v.close();
      });
    }
  });
}
