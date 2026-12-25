// The rider's class view while the class and the sensors change under it, at the ordinary and at larger
// text sizes (issue #1363; docs/design/rider.md, "Large text"): no word, value or notice moves a key or
// changes its size, so a press is not lost; the view is whole after each change; what gave way comes
// back; the running numbers alone fit nothing; and a change of text size or window ends as a page
// opened in it would. On the fake site and live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { LARGE_STATES, measureRider, riderText } from "../lib/rider-large-text.ts";
import { another, connect, press, tick } from "../lib/rider-sensor-stages.ts";
import { IN, NICK24, RUN, WORST, inClass, variant } from "../lib/rider-stages.ts";
import type { State } from "../lib/rider-stages.ts";
import { BIKE, STRAP, bikeBytes, cancel, drop, hrBytes, notify } from "../lib/sensor-fake.ts";
import { observed } from "../lib/text-size.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360], [412, 732], [375, 667], [430, 932], [932, 430]] as const;
const CHECKED = SIZES.slice(0, 4);
const HR = 0x2a37;
const BIKE_DATA = 0x2ad2;
/** A reading is written at most once a second. */
const READ_MS = 1100;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

/** Joined, with the class on the screen and the phone's text at `percent`. */
async function openAt(width: number, height: number, percent: number, state: State = RUN, nickname = "Anna"): Promise<RiderFake> {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
  await inClass(state, true, nickname)(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  if (percent !== 100) await riderText(f.page, percent);
  return f;
}

/** The box of each key. */
const boxes = (f: RiderFake): Promise<string> =>
  f.page.evaluate(() => [...document.querySelectorAll(".keys .key")].map((k) => {
    const r = k.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(" ");
  }).join("; "));
const keyWords = (f: RiderFake): Promise<string[]> => f.page.locator(".keys .kl").allInnerTexts();

let seq = 5000;
const say = (state: State) => async (f: RiderFake): Promise<void> => {
  f.live.send({ ...state, seq: ++seq });
  const name = String(((state.now as State).zone as State).name);
  await f.page.waitForFunction((n) => document.querySelector(".gel-name")?.textContent === n, name);
};
const lengths = (ms: number): State => variant(RUN, { next: (RUN.next as State[]).map((n) => ({ ...n, lengthMs: ms })) });
const heart = (bpm: number) => async (f: RiderFake): Promise<void> => {
  await notify(f.page, STRAP.id, HR, hrBytes(bpm));
  await tick(READ_MS)(f);
};
const ride = (watts: number, rpm: number) => async (f: RiderFake): Promise<void> => {
  await notify(f.page, BIKE.id, BIKE_DATA, bikeBytes(watts, rpm));
  await tick(READ_MS)(f);
};
const lose = (id: string) => async (f: RiderFake): Promise<void> => {
  await drop(f.page, id);
  await tick()(f);
  await f.page.waitForSelector(".splate");
};
/** The lost sensor is found: its key is pressed, and it answers. */
const find = async (f: RiderFake): Promise<void> => {
  await f.page.click("[data-action=reconnect_sensor]");
  await tick()(f);
  await f.page.waitForSelector("[data-action=sensors]:not(.dis)");
};

/** The changes of a class, each from the one before it. */
const CHANGES: readonly (readonly [string, (f: RiderFake) => Promise<void>])[] = [
  ["the list of sensors is open", press("sensors")],
  ["the list is closed", async (f) => { await cancel(f.page); await tick()(f); }],
  ["a strap is connected", connect(STRAP)],
  ["two digits", heart(99)],
  ["three digits", heart(163)],
  ["a bike too", another(BIKE)],
  ["three digits of power", ride(227, 91)],
  ["four digits of power", ride(1999, 199)],
  ["the next rows are longer", say(lengths(3_540_000))],
  ["the strap is lost", lose(STRAP.id)],
  ["the strap is found", find],
  ["its values are back", heart(163)],
  ["the longest words", say(WORST)],
  ["the strap is lost again", lose(STRAP.id)],
  ["the first interval again", say(RUN)],
];

describe("the rider's class view while the class changes", () => {
  for (const [width, height] of SIZES) {
    for (const percent of [100, 130, 150, 200]) {
      it(`${width} x ${height}, ${percent} %: no change moves a key, and the view is whole after each`, async () => {
        const f = await openAt(width, height, percent);
        const keys = await boxes(f);
        const said = new Set<string>();
        const problems: string[] = [];
        for (const [what, change] of CHANGES) {
          await change(f);
          said.add((await keyWords(f))[1]);
          const now = await boxes(f);
          if (now !== keys) problems.push(`${what}: the keys are at ${now}, were at ${keys}`);
          if (percent !== 100) problems.push(...(await measureRider(f.page, percent, null)).problems.map((p) => `${what}: ${p}`));
        }
        assert.deepEqual(problems, []);
        assert.deepEqual([...said].sort(), ["Choosing…", "Connect a sensor", "Reconnect", "Sensors"], "a word of the key was not shown");
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }

  it("a longer nickname and the longest class time keep the keys where they are", async () => {
    for (const percent of [100, 200]) {
      const [short, long] = [await openAt(390, 844, percent), await openAt(390, 844, percent, WORST, NICK24)];
      assert.equal(await boxes(long), await boxes(short), `${percent} %`);
      for (const f of [short, long]) await f.context.close();
    }
  });
});

describe("a press on a rider's key while the words change", () => {
  // Where it begins: 3 px inside the key's corners.
  const EDGES = [["top left", 3, 3], ["bottom right", -3, -3]] as const;
  for (const [width, height] of CHECKED) {
    for (const [edge, dx, dy] of EDGES) {
      it(`${width} x ${height}, 200 %, from the ${edge}: a sensor is lost and found again, no key moves, the press counts`, async () => {
        const f = await openAt(width, height, 200);
        await connect(STRAP)(f);
        await heart(163)(f);
        const keys = await boxes(f);
        /** A press on My numbers, with `change` between the finger's down and up; then back to the class. */
        const during = async (what: string, change: (f: RiderFake) => Promise<void>): Promise<void> => {
          const b = (await f.page.locator("[data-action=my_numbers]").boundingBox())!;
          await f.page.mouse.move(dx > 0 ? b.x + dx : b.x + b.width + dx, dy > 0 ? b.y + dy : b.y + b.height + dy);
          await f.page.mouse.down();
          await change(f);
          assert.equal(await boxes(f), keys, `${what}: a key moved under the finger`);
          await f.page.mouse.up();
          await f.page.waitForSelector("#rider-ftp", { timeout: 5000 });
          await press("done")(f);
          await f.page.waitForSelector(".run");
          assert.equal(await boxes(f), keys, `${what}: the keys are elsewhere after the press`);
        };
        await during("lost", lose(STRAP.id));
        // Reconnect is pressed by the keyboard, so the finger stays where it is.
        await during("found", async (g) => {
          await g.page.focus("[data-action=reconnect_sensor]");
          await g.page.keyboard.press("Enter");
          await tick()(g);
          await g.page.waitForSelector("[data-action=sensors]:not(.dis)");
        });
        await during("three digits after two", async (g) => {
          await heart(99)(g);
          await heart(163)(g);
        });
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }
});

/** What the fitting decided, with the digits that run left out. */
const decided = (f: RiderFake): Promise<unknown> =>
  f.page.evaluate(() => ({
    view: document.querySelector("main")!.className,
    rows: document.querySelector(".coming")!.className,
    sizes: [...document.querySelectorAll("main [data-tier]")].map((e) => `${(e.textContent ?? "").replace(/\d/g, "0")} ${e.getClientRects().length ? getComputedStyle(e).fontSize : "out"}`),
  }));

describe("when the rider's class view is fitted again", () => {
  /** Counts each time the view is fitted: the fitting begins by naming the text size on the view. */
  const count = (f: RiderFake): Promise<void> =>
    f.page.evaluate(() => {
      const set = CSSStyleDeclaration.prototype.setProperty;
      Object.assign(globalThis, { __fits: 0 });
      CSSStyleDeclaration.prototype.setProperty = function (name: string, ...rest: [string | null, string?]) {
        if (name === "--text-scale") (globalThis as unknown as { __fits: number }).__fits += 1;
        return set.call(this, name, ...rest);
      };
    });
  const fits = async (f: RiderFake): Promise<number> => {
    await observed(f.page);
    return f.page.evaluate(() => (globalThis as unknown as { __fits: number }).__fits);
  };

  it("never for the running clock or a reading's new digits alone, and once for other words", async () => {
    const f = await openAt(390, 844, 200);
    await connect(STRAP)(f);
    await heart(163)(f);
    // The computer is heard of, and the strap goes on reading: without either the words change.
    await say(RUN)(f);
    await count(f);
    const clock = (): Promise<string> => f.page.locator(".count").innerText();
    const before = await clock();
    for (let k = 0; k < 2; k += 1) await heart(163)(f);
    assert.notEqual(await clock(), before, "the clock does not run: the case shows nothing");
    await say(RUN)(f);
    for (const bpm of [100, 188]) await heart(bpm)(f);
    assert.equal(await f.page.locator(".rd .n").innerText(), "188");
    assert.equal(await fits(f), 0, "fitted for the running numbers");
    await say(RUN)(f);
    await heart(99)(f);
    assert.equal(await fits(f), 1, "not fitted once for a reading with fewer digits");
    await say(lengths(3_540_000))(f);
    assert.equal(await fits(f), 2, "not fitted once for the next rows");
    await f.context.close();
  });

  it("once for a turned phone, which tells of itself more than once, and with few layouts", async () => {
    /** A fit of the worst view took 550 layouts, and seconds on a slow phone (issue #1363). */
    const MOST = 200;
    /** The views with a plate have more to leave out. */
    const PLATES = ["sensors-lost", "sensors-both-lost", "sensors-both-lost-strap", "sensors-second-lost", "sensors-worst-lost", "sensors-both-choosing"];
    for (const [width, height] of CHECKED) for (const state of ["sensors-worst", ...PLATES]) {
      const def = LARGE_STATES[state];
      const f = await openRider(browser, { width, height, clock: true, mobile: true, ...def.open });
      await def.stage(f);
      await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
      await riderText(f.page, 200);
      const cdp = await f.context.newCDPSession(f.page);
      await cdp.send("Performance.enable");
      const layouts = async (): Promise<number> => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "LayoutCount")!.value;
      await count(f);
      const before = await layouts();
      await f.page.setViewportSize({ width: height, height: width });
      assert.equal(await fits(f), 1, `${state}, ${width} x ${height}, turned`);
      const took = (await layouts()) - before;
      assert.ok(took > 0 && took <= MOST, `${state}, ${width} x ${height}, turned: ${took} layouts`);
      assert.deepEqual((await measureRider(f.page, 200, null)).problems, []);
      await f.context.close();
    }
  });

  it("a reading's widest digits have their room before they come", async () => {
    for (const [width, height] of CHECKED) {
      const f = await openAt(width, height, 200);
      await connect(STRAP)(f);
      await heart(111)(f);
      const narrow = await decided(f);
      await heart(200)(f);
      assert.equal(await f.page.locator(".rd .n").innerText(), "200");
      assert.deepEqual(await decided(f), narrow);
      assert.deepEqual((await measureRider(f.page, 200, null)).problems, [], `${width} x ${height}`);
      await f.context.close();
    }
  });

  for (const [width, height] of CHECKED) {
    it(`${width} x ${height}: what gave way for a lost sensor and long words comes back`, async () => {
      const f = await openAt(width, height, 200);
      await connect(STRAP)(f);
      await heart(163)(f);
      const first = await decided(f);
      await lose(STRAP.id)(f);
      await say(WORST)(f);
      assert.notDeepEqual(await decided(f), first, "nothing gave way: the case shows nothing");
      await say(RUN)(f);
      await find(f);
      await heart(163)(f);
      assert.deepEqual(await decided(f), first);
      await f.context.close();
    });

    it(`${width} x ${height}: a changed text size and a turned window end as a page opened in them would`, async () => {
      const [changed, fresh] = [await openAt(height, width, 150), await openAt(width, height, 100)];
      // The text size is there before the class view is.
      await press("my_numbers")(fresh);
      await riderText(fresh.page, 200);
      await press("done")(fresh);
      await observed(fresh.page);
      await riderText(changed.page, 200);
      await changed.page.setViewportSize({ width, height });
      await changed.page.waitForFunction((w) => document.documentElement.clientWidth === w, width, { polling: 50 });
      await observed(changed.page);
      const [a, b] = [await decided(changed), await decided(fresh)];
      assert.deepEqual(a, b);
      assert.equal(await boxes(changed), await boxes(fresh));
      for (const f of [changed, fresh]) await f.context.close();
    });
  }
});

describe("the rider's pages at 200 % text", () => {
  for (const [width, height] of CHECKED) {
    it(`${width} x ${height}: each scrolls down to its end by the wheel, and never sideways`, async () => {
      const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
      await riderText(f.page, 200);
      const reads = async (what: string, last: string): Promise<void> => {
        await f.page.mouse.move(width / 2, height / 2);
        await f.page.mouse.wheel(0, 20_000);
        await f.page.waitForFunction((sel) => {
          const all = document.querySelectorAll(sel);
          const r = all[all.length - 1].getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight + 0.5;
        }, last, { polling: 50, timeout: 5000 }).catch(() => assert.fail(`${what}: ${last} cannot be scrolled to`));
        await f.page.mouse.wheel(20_000, 0);
        await observed(f.page);
        assert.equal(await f.page.evaluate(() => Math.max(scrollX, document.body.scrollLeft)), 0, `${what} scrolls sideways`);
      };
      await reads("the join form", "[data-action=join]");
      await inClass(RUN)(f);
      await press("my_numbers")(f);
      await reads("My numbers", "[data-action=done]");
      await press("done")(f);
      await connect(STRAP)(f);
      await another(BIKE)(f);
      await press("sensors")(f);
      await reads("the sensors sheet", "[data-action=done]");
      await press("done")(f);
      f.live.send({ v: 1, type: "ended", reason: "dropped" });
      await f.page.waitForSelector(".run", { state: "detached" });
      await reads("removed", ".page [data-tier]");
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }

  it("a page fits itself again when its words, the text size or the window change", async () => {
    const f = await openAt(640, 360, 200);
    await connect(STRAP)(f);
    await another(BIKE)(f);
    await press("sensors")(f);
    const shown = (): Promise<string[]> => f.page.evaluate(() => [document.querySelector("main")!.className, document.querySelector(".devs")!.className, ...[...document.querySelectorAll("main [data-tier]")].map((e) => getComputedStyle(e).fontSize)]);
    await drop(f.page, BIKE.id);
    await tick()(f);
    await f.page.waitForSelector("[data-action=reconnect_sensor]");
    assert.deepEqual((await measureRider(f.page, 200, null)).problems, []);
    const lost = await shown();
    await riderText(f.page, 100);
    assert.equal(await f.page.locator("main.large, .under, main [style*=font-size]").count(), 0, "something of the larger text is left");
    await riderText(f.page, 200);
    assert.deepEqual(await shown(), lost);
    // The phone apps write a new page over the one on the screen, and so take off what the fitting put on.
    await f.page.evaluate(() => {
      document.querySelector("main")!.classList.remove("large");
      document.querySelector(".devs")!.classList.remove("under");
      for (const e of document.querySelectorAll("main [data-tier][style]")) e.removeAttribute("style");
    });
    await observed(f.page);
    assert.deepEqual(await shown(), lost);
    await f.context.close();
  });

  it("a turned page holds its words as one fitted there from the start", async () => {
    // Larger than phones offer, so that words are held on both sides.
    const f = await openAt(640, 360, 300);
    await press("my_numbers")(f);
    const sizes = (): Promise<string[]> => f.page.evaluate(() => [...document.querySelectorAll("main [data-tier]")].map((e) => getComputedStyle(e).fontSize));
    await f.page.setViewportSize({ width: 430, height: 932 });
    await f.page.waitForFunction(() => document.documentElement.clientWidth === 430, null, { polling: 50 });
    await observed(f.page);
    const turned = await sizes();
    assert.ok(await f.page.locator("main [data-tier][style*=font-size]").count(), "no word is held: the case shows nothing");
    await riderText(f.page, 100);
    await riderText(f.page, 300);
    assert.deepEqual(turned, await sizes());
    await f.context.close();
  });
});
