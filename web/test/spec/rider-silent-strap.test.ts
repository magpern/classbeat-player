// The rider's class view while the bike gives readings and the heart strap is silent (issue #1376;
// docs/design/rider.md, "Fitting steps"): the line about the strap and the next rows are never over each
// other, the further next rows go before the line, and the first next row and the main numbers stay.
// And two measures of the same page: a card of the sensors sheet with its key under the name has even
// spacing, and the tail of "bpm" keeps clear of the gauge under it. On the fake site, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("ordinary class, 360 x 640") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { riderText } from "../lib/rider-large-text.ts";
import { another, connect, tick } from "../lib/rider-sensor-stages.ts";
import { SENSOR_STATES } from "../lib/rider-sensor-states.ts";
import { IN, NICK24, RUN, WORST, inClass } from "../lib/rider-stages.ts";
import type { StateDef } from "../lib/rider-stages.ts";
import { BIKE, STRAP, bikeBytes, drop, hrBytes, notify } from "../lib/sensor-fake.ts";

const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const TEXT = [100, 130, 150, 200] as const;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

async function view(width: number, height: number, open: StateDef["open"], stage: (f: RiderFake) => Promise<void>): Promise<RiderFake> {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...open });
  await stage(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  return f;
}
const state = (name: string, width: number, height: number): Promise<RiderFake> => view(width, height, SENSOR_STATES[name].open, SENSOR_STATES[name].stage);

/** At 100 % as the view was drawn, and at each larger text. */
async function atEachText(f: RiderFake, check: (percent: number) => Promise<void>): Promise<void> {
  for (const percent of TEXT) {
    if (percent !== 100) await riderText(f.page, percent);
    await check(percent);
  }
  await f.context.close();
}

/** What is wrong with the line about the strap, and which next rows are there. */
const line = (f: RiderFake): Promise<{ problems: string[]; hint: boolean; rows: number; all: number }> =>
  f.page.evaluate(() => {
    const shown = (e: Element): boolean => e.getClientRects().length > 0;
    const boxes = (selector: string): DOMRect[] => [...document.querySelectorAll(selector)].filter(shown).map((e) => e.getBoundingClientRect());
    const [hint] = boxes(".sens > .hint");
    const next = [...document.querySelectorAll(".coming > .next")];
    const problems: string[] = [];
    // Each next row and the label before them, against the line and every row of the readings.
    for (const row of boxes(".coming > *")) for (const [name, box] of [...(hint ? [["the line", hint] as const] : []), ...boxes(".sens [data-tier]:not(.hint)").map((b) => ["a reading", b] as const)]) {
      const deep = Math.min(row.bottom, box.bottom) - Math.max(row.top, box.top);
      if (deep > 0.5 && row.left < box.right && row.right > box.left) problems.push(`${name} is ${deep.toFixed(1)} px over a next row`);
    }
    if (!next.length || !shown(next[0])) problems.push("the first next row is gone");
    const numbers = [...document.querySelectorAll(".count, .sens .rd .n")];
    if (numbers.length !== 4 || !numbers.every(shown)) problems.push("a main number is gone");
    if (!hint && !document.querySelector(".sens .rd.none")) problems.push("the line is gone and no dash says it");
    return { problems, hint: !!hint, rows: next.filter(shown).length, all: next.length };
  });

describe("the rider's class view with a bike's readings and a silent strap", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [name, id] of [["ordinary class", "sensors-silent-strap"], ["longest class", "sensors-worst-silent-strap"]]) {
    for (const [width, height] of [[360, 640], [375, 667], [390, 844], [412, 732], [640, 360], [844, 390]]) {
      const title = `${name}, ${width} x ${height}`;
      if (ONLY && !ONLY.test(title)) continue;
      it(title, async () => {
        const f = await state(id, width, height);
        await atEachText(f, async (percent) => {
          const at = await line(f);
          assert.deepEqual(at.problems, [], `at ${percent} %`);
          // Upright, at the ordinary size, the further rows make room for the line.
          if (percent === 100 && name === "ordinary class" && width < height) assert.ok(at.hint, "the line is gone, and there was room without the further next rows");
        });
      });
    }
  }

  it("a card with its key under the name has even spacing sideways", async () => {
    for (const [width, height] of [[844, 390], [640, 360]]) {
      const f = await state("sensors-worst-sheet", width, height);
      await atEachText(f, async (percent) => {
        const cards = await f.page.evaluate(() =>
          [...document.querySelectorAll(".devs.under > .dev")].map((card) => {
            const [box, who, key] = [card, card.querySelector(".who")!, card.querySelector(".key")!].map((e) => e.getBoundingClientRect());
            const edge = parseFloat(getComputedStyle(card).borderTopWidth);
            return [who.top - box.top - edge, key.top - who.bottom, box.bottom - edge - key.bottom];
          }),
        );
        // On the lowest screen the key stands beside the name at the ordinary size.
        assert.equal(cards.length, percent === 100 && width === 640 ? 0 : 2, `${width} x ${height} at ${percent} %: another number of cards`);
        for (const air of cards) assert.ok(Math.max(...air) - Math.min(...air) <= 1, `${width} x ${height} at ${percent} %: ${air.map((a) => a.toFixed(1)).join(", ")} px over the name, over the key and under it`);
      });
    }
  });

  it("the tail of bpm keeps clear of the gauge under it", async () => {
    for (const [width, height] of [[844, 390], [640, 360]]) for (const [state, nickname] of [[RUN, "Anna"], [WORST, NICK24]] as const) {
      const bike = { ...BIKE, id: "long", name: "KICKR_BIKE_SHIFT_4F2E8C21A0" };
      const f = await view(width, height, IN, async (g) => {
        await inClass(state, true, nickname)(g);
        await connect(STRAP)(g);
        await another(bike)(g);
        await notify(g.page, STRAP.id, 0x2a37, hrBytes(230));
        await notify(g.page, bike.id, 0x2ad2, bikeBytes(1999, 199));
        await tick()(g);
        await drop(g.page, bike.id);
        await tick()(g);
      });
      let seen = 0;
      await atEachText(f, async (percent) => {
        if (percent === 100) return;
        const airs = await f.page.evaluate(() => {
          const pen = document.createElement("canvas").getContext("2d")!;
          const shown = (e: Element): boolean => e.getClientRects().length > 0;
          return [...document.querySelectorAll(".sens .gauge:not(.none)")].filter(shown).flatMap((gauge) => {
            const g = gauge.getBoundingClientRect();
            return [...gauge.parentElement!.querySelectorAll(".u")].filter(shown).map((unit) => {
              const css = getComputedStyle(unit);
              const range = document.createRange();
              range.selectNodeContents(unit);
              const box = range.getBoundingClientRect();
              pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
              const m = pen.measureText(unit.textContent!);
              const base = box.top + (box.height * m.fontBoundingBoxAscent) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
              return g.top - base - m.actualBoundingBoxDescent;
            });
          });
        });
        seen += airs.length;
        for (const air of airs) assert.ok(air >= 2, `${width} x ${height} at ${percent} %: ${air.toFixed(1)} px from the tail to the gauge`);
      });
      assert.ok(seen > 0, `${width} x ${height}: no gauge under a unit at any text`);
    }
  });
});
