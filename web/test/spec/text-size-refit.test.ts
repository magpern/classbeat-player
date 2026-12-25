// The rider page, the room screen and the companion page fit their text again when the text size
// changes (issues #1275 and #1280).
// Android's web view takes the system's text size while the page runs and no `resize` tells of it
// (test/lib/text-size.ts), so what was fitted would stay as it was until the next redraw. The views
// notice it by themselves (room/text-refit.ts). "Right" is what a fit made afresh decides, asked for
// with an event each page already answers. Nothing here waits for a time.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { harnessUrl, launch } from "../lib/browser.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";
import { openRider } from "../lib/rider-fake.ts";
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

/** How often observers were disconnected from now on. */
const countDisconnects = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const w = globalThis as unknown as { __left: number };
    w.__left = 0;
    const disconnect = ResizeObserver.prototype.disconnect;
    ResizeObserver.prototype.disconnect = function (this: ResizeObserver) {
      w.__left++;
      disconnect.call(this);
    };
  });
const disconnects = (page: Page): Promise<number> => page.evaluate(() => (globalThis as unknown as { __left: number }).__left);
/** How often a fit started from now on: each begins by taking the class `first` off, whether it is there or not. */
const countCalls = (page: Page, first: string): Promise<void> =>
  page.evaluate((name) => {
    const w = globalThis as unknown as { __calls: number };
    w.__calls = 0;
    const remove = DOMTokenList.prototype.remove;
    DOMTokenList.prototype.remove = function (this: DOMTokenList, ...names: string[]) {
      if (names[0] === name) w.__calls++;
      remove.apply(this, names);
    };
  }, first);
const calls = (page: Page): Promise<number> => page.evaluate(() => (globalThis as unknown as { __calls: number }).__calls);
/** Every face of the page is in, so no later font load fits a view. */
const loadFonts = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load()));
    await document.fonts.ready;
  });
  await observed(page);
};

/** A lost sensor's plate over the class, which nothing redraws until the rider acts, at a height where larger text leaves out one more next row. */
const rider = async (): Promise<RiderFake> => {
  const f = await openRider(offline, { width: 360, height: 664, clock: true, mobile: true, ...IN });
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

  // "My numbers" and "Done" draw the class view anew, all in one task: no rendering step comes between.
  for (const [what, percent] of [["a text size changed before the first rendering step is not missed", 130], ["an ordinary first drawing is fitted once", 100]] as const) {
    it(what, async () => {
      const f = await rider();
      const ordinary = await nextRows(f.page);
      await loadFonts(f.page);
      await countCalls(f.page, "fit-L2");
      await f.page.evaluate((p) => {
        document.querySelector<HTMLElement>("[data-action=my_numbers]")!.click();
        document.querySelector<HTMLElement>("[data-action=done]")!.click();
        if (p !== 100) document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`);
      }, percent);
      await observed(f.page);
      if (percent === 100) {
        assert.equal(await calls(f.page), 1);
        assert.equal(await nextRows(f.page), ordinary);
      } else {
        const shown = await nextRows(f.page);
        assert.equal(shown, await afresh(f.page, nextRows), "the change was missed");
        assert.notEqual(shown, ordinary, "the larger text gave the same decision: the case shows nothing");
      }
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }

  it("a replaced view stops watching the text size", async () => {
    const f = await rider();
    await countDisconnects(f.page);
    await f.page.click("[data-action=my_numbers]");
    await f.page.waitForSelector(".run", { state: "detached" });
    assert.equal(await disconnects(f.page), 1);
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

  it("a room that is destroyed stops watching its size and the text size", async () => {
    const page = await room("running", 844, 390);
    await page.goto(harnessUrl("running", "virtual=1"));
    const begin = (): Promise<void> => page.evaluate(() => window.drive.begin({ fixture: "running", events: [] }, false));
    await begin();
    await countDisconnects(page);
    // A second class destroys the first one's screen.
    await begin();
    assert.equal(await disconnects(page), 2);
    await page.context().close();
  });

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

type State = Record<string, unknown>;
const long = (words: string, n: number): string => words.repeat(Math.ceil(n / words.length)).slice(0, n).trimEnd().padEnd(n, "x");
const ANNOUNCED = examples("companion-state", "valid").find((e) => e.name.endsWith("/resync-announced.json"))?.value as State;
const zone = (number: number) => ({ number, name: long("Sustained threshold climb with standing surges ", 80) });
/** A paused class with three next rows, a long cue and two hold keys: nothing on it changes by itself. */
const PAUSED: State = {
  ...ANNOUNCED,
  status: "paused",
  allowed: ["resume", "skip"],
  now: { index: 4, zone: zone(4), cue: long("Stay seated, push through the climb and keep the cadence ", 56), remainingMs: 46000 },
  next: [800000, 860000, 980000].map((startMs, k) => ({ startMs, lengthMs: 60000, zone: zone([2, 5, 7][k]), cue: "Recover" })),
};

/** The companion, connected, with its class view not yet drawn. */
const connected = async (): Promise<Fake> => {
  const f = await openCompanion(offline, { width: 390, height: 844, stored: `cbp_ctl_${SECRET43}`, clock: true, mobile: true });
  for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
  await f.page.clock.runFor(100);
  await loadFonts(f.page);
  return f;
};
const companion = async (): Promise<Fake> => {
  const f = await connected();
  f.live.send(PAUSED);
  await f.page.waitForSelector(".run .coming");
  await observed(f.page);
  return f;
};
/** What the fitting decided: the rows given way. */
const decision = (page: Page): Promise<string> =>
  page.evaluate(() => `${document.querySelector(".run")!.className} | ${document.querySelectorAll(".coming > .next.cut").length} cut`);
/** The companion fitted afresh, as a turn of the phone would. */
const turned = async (page: Page): Promise<string> => {
  await page.evaluate(() => void dispatchEvent(new Event("resize")));
  return decision(page);
};

describe("the companion page and the text size", () => {
  it("a larger and then a smaller text: the next rows fit again at once", async () => {
    const f = await companion();
    const ordinary = await decision(f.page);
    await textSize(f.page, 130);
    const larger = await decision(f.page);
    assert.equal(larger, await turned(f.page), "stale after the change");
    assert.notEqual(larger, ordinary, "the larger text gave the same decision: the case shows nothing");
    await textSize(f.page, 100);
    assert.equal(await decision(f.page), ordinary);
    assert.deepEqual(f.errors, []);
    await f.context.close();
  });

  it("nothing is fitted while nothing changes, and a change is followed once", async () => {
    const f = await companion();
    await countCalls(f.page, "tight");
    await observed(f.page);
    assert.equal(await calls(f.page), 0);
    await textSize(f.page, 130);
    await observed(f.page);
    assert.equal(await calls(f.page), 1);
    await f.context.close();
  });

  for (const [what, percent] of [["a text size changed before the first rendering step is not missed", 130], ["an ordinary first drawing is fitted once", 100]] as const) {
    it(what, async () => {
      const f = await connected();
      await countCalls(f.page, "tight");
      // A mutation observer is told at the end of the task that draws the view, before any rendering step.
      await f.page.evaluate((p) => {
        const drawn = new MutationObserver(() => {
          if (!document.querySelector(".run .coming")) return;
          drawn.disconnect();
          if (p !== 100) document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`);
        });
        drawn.observe(document.body, { childList: true, subtree: true });
      }, percent);
      f.live.send(PAUSED);
      await f.page.waitForSelector(".run .coming");
      await observed(f.page);
      if (percent === 100) assert.equal(await calls(f.page), 1);
      else {
        const shown = await decision(f.page);
        assert.equal(shown, await turned(f.page), "the change was missed");
      }
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }

  it("a held key stays held through a change, and fires", async () => {
    const f = await companion();
    const before = await decision(f.page);
    const key = await f.page.$("[data-action=resume]");
    const box = await key!.boundingBox();
    await f.page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await f.page.mouse.down();
    await f.page.clock.runFor(300);
    await textSize(f.page, 130);
    assert.notEqual(await decision(f.page), before, "not fitted while the key was held");
    assert.ok(await key!.evaluate((b) => b.isConnected && b.classList.contains("holding")), "the press was lost");
    await f.page.clock.runFor(700);
    const commands = f.live.sent.filter((t) => t.includes('"command"'));
    assert.deepEqual(commands.map((t) => (JSON.parse(t) as { action: string }).action), ["resume"]);
    await f.page.mouse.up();
    assert.deepEqual(f.errors, []);
    await f.context.close();
  });

  it("a replaced view stops watching the text size", async () => {
    const f = await companion();
    await countDisconnects(f.page);
    f.live.send({ v: 1, type: "ended", reason: "host_ended" });
    await f.page.waitForSelector(".run", { state: "detached" });
    assert.equal(await disconnects(f.page), 1);
    await f.context.close();
  });
});
