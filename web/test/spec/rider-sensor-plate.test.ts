// The readings, a sensor plate and the gauges fit the rider's class view (issue #1369;
// docs/design/rider.md, "A sensor plate, upright" and "A gauge sideways"): every state with a reading or
// a plate at the ten sizes, with the phone's text at 100, 130, 150 and 200 %. Nothing is over anything
// else, the plate ends 7.5 px or more above what is under it, a gauge sideways is at least 80 x 10 px and the keys
// stand where they stand without a plate. At 100 % the view gives way in the spec's steps, each only
// where the one before was not enough. On the fake site and live process, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("sensors-lost-375x667") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import { largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";
import { RUNNING_STATES } from "../lib/rider-running-states.ts";
import { tick } from "../lib/rider-sensor-stages.ts";
import { SENSOR_STATES } from "../lib/rider-sensor-states.ts";
import { BIKE, bikeBytes, notify } from "../lib/sensor-fake.ts";

const SIZES = [[360, 640], [375, 667], [390, 844], [412, 732], [430, 932], [640, 360], [667, 375], [732, 412], [844, 390], [932, 430]] as const;
const TEXT = [130, 150, 200] as const;
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const STATES = Object.fromEntries(Object.entries({ ...SENSOR_STATES, ...RUNNING_STATES }).filter(([, def]) => !def.form));

/** The tail of a "p" that is at most 1 px over the plate under it, at 100 % and at no larger text. */
const TAIL = /^over each other: "steps\/min" and the splate "Sensor lost.*" \((0\.\d|1\.0) px\)$/;

interface Fitted {
  /** The steps the view has taken, by their names in the spec, in its order. */
  readonly steps: readonly string[];
  /** The steps there are for this view. */
  readonly all: readonly string[];
  /** The steps that were not needed: without the last one everything fits, or a next row that is left out has room. */
  readonly idle: readonly string[];
}

/** Which steps the view gave way in, and whether the last one was needed. */
const fitted = (page: Page): Promise<Fitted | null> =>
  page.evaluate(() => {
    const run = document.querySelector<HTMLElement>("main.run")!;
    const plate = run.querySelector<HTMLElement>(".splate");
    const effort = run.querySelector<HTMLElement>(".effort.sens");
    if (!effort) return null;
    const lying = innerWidth > innerHeight;
    const head = plate?.querySelector(".h")?.textContent;
    const hidden = (e: Element): boolean => getComputedStyle(e).display === "none";
    const gauges = [...effort.querySelectorAll<HTMLElement>(".gauge:not(.none)")];
    const live = gauges.filter((g) => !plate || !g.closest(".m.lost"));
    const rows = [...run.querySelectorAll<HTMLElement>(".next ~ .next")];
    const solo = effort.querySelector<HTMLElement>(".rd.solo");
    const label = solo?.closest(".m")?.querySelector(".lbl");
    const beside = !!solo && !!label && solo.getBoundingClientRect().top < label.getBoundingClientRect().bottom;
    const lost = gauges.filter((g) => !live.includes(g));
    const under = gauges.some((g) => !hidden(g) && g.getBoundingClientRect().top > g.closest(".m")!.querySelector(".ev")!.getBoundingClientRect().bottom - 1);
    /** Each step for this view: whether it is taken, and how it is taken back. */
    const step = (name: string, has: boolean, taken: boolean, undo: string): [string, boolean, string][] => (has ? [[name, taken, undo]] : []);
    const third = step("third row", rows.length > 1, !!rows[1] && hidden(rows[1]), "fit-L2 fit-P2");
    const second = step("second row", rows.length > 0, !!rows[0] && hidden(rows[0]), "fit-L1 fit-P1");
    const dt = plate?.querySelector(".dt");
    const detail = step("detail", !!dt, !!dt && hidden(dt), "no-detail");
    const rest = step("gauges", live.length > 0, live.some(hidden), "no-gauges");
    // Where no dash says which sensor is lost, the line that does goes last.
    const named = head === "Sensor lost" && !run.querySelector(".rd.none");
    const ending = named ? [...rest, ...detail] : [...detail, ...rest];
    // Upright the cadence gives way for the line under the readings first (issue #1376). A line that is advice
    // goes before the next rows (issue #1385), one about a silent sensor after them. With no line the cadence
    // gives way only after the rows.
    const hint = effort.querySelector(".hint");
    const line = step("hint", !!hint, !!hint && hidden(hint), "no-hint");
    const cadence = step("cadence", !!solo, beside, "solo-beside");
    const advice = !!hint?.matches(".advice");
    const rowsAndLine = advice ? [...line, ...third, ...second] : [...third, ...second, ...line];
    const list = lying
      ? [...(plate ? line : rowsAndLine), ...ending.filter((s) => detail.includes(s) || under || s[1])]
      : plate
        ? [...step("lost gauge", lost.length > 0, lost.every(hidden), "no-lost"), ...cadence, ...third, ...second, ...ending]
        : hint ? [...cadence, ...rowsAndLine] : [...third, ...second, ...cadence];
    const fits = (): boolean => {
      const below = run.querySelector(lying ? ".keys" : ".coming")!.getBoundingClientRect().top;
      return run.scrollHeight <= run.clientHeight && (plate ? below - plate.getBoundingClientRect().bottom >= 7.5 : effort.scrollHeight <= effort.clientHeight);
    };
    const taken = list.filter(([, t]) => t);
    const last = taken[taken.length - 1];
    /** Whether everything fits with a step taken back. */
    const without = ([, , undo]: [string, boolean, string]): boolean => {
      const on = undo.split(" ").flatMap((c) => [...run.querySelectorAll(`.${c}`), ...(run.classList.contains(c) ? [run] : [])].map((e) => [e, c] as const));
      for (const [e, c] of on) e.classList.remove(c);
      const whole = on.length === 0 || fits();
      for (const [e, c] of on) e.classList.add(c);
      return whole;
    };
    const idle: string[] = [];
    // A next row goes before a later step, and is back where that step left it room: upright with a plate, and without the hint.
    const unhinted = line.some(([, t]) => t);
    const returns = (!lying && !!plate) || unhinted || (!hint && !plate && cadence.some(([, t]) => t));
    const row = returns ? taken.filter((s) => third.includes(s) || second.includes(s)).pop() : undefined;
    if (row && without(row)) idle.push(row[0]);
    // Advice is back where the rows left it room.
    if (advice && unhinted && without(line[0])) idle.push("hint");
    // The steps after the rows.
    const later = [...ending, ...(advice ? [] : line), ...(hint || plate ? [] : cadence)];
    if (last) {
      const coming = run.querySelector(".coming")!;
      const was = coming.className;
      if (returns && later.includes(last)) coming.classList.add("fit-L2", "fit-P2", "fit-L1", "fit-P1");
      if (without(last)) idle.push(last[0]);
      coming.className = was;
    }
    const back = returns && last && later.includes(last) ? [...third, ...second].map(([n]) => n) : [];
    // Advice that has its place back was taken before the rows that are left out.
    if (advice && !unhinted && taken.some((s) => third.includes(s) || second.includes(s))) back.push("hint");
    return { steps: list.filter(([n, t]) => t || back.includes(n)).map(([n]) => n), all: list.map(([n]) => n), idle };
  });

/**
 * Gauges that are gone without need: some of the live ones and not all, and sideways a lost one that has 80 px
 * beside its plan. With the classes that move them off, a gauge stands there again and can be measured.
 */
const lostGauges = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const run = document.querySelector<HTMLElement>("main.run")!;
    const hidden = (e: Element): boolean => getComputedStyle(e).display === "none";
    const [live, lost] = [".m:not(.lost)", ".m.lost"].map((m) => [...run.querySelectorAll<HTMLElement>(`.sens:has(.splate) ${m} > .gauge:not(.none)`)]);
    const out = live.some(hidden) && !live.every(hidden) ? ["only some of the live gauges are gone"] : [];
    if (innerWidth < innerHeight || !lost.some(hidden) || (live.length > 0 && live.every(hidden))) return out;
    const was = run.className;
    run.classList.remove("no-lost", "gauges-under", "no-gauges");
    const width = Math.min(...lost.map((g) => g.getBoundingClientRect().width));
    run.className = was;
    return width >= 80 ? [...out, `a lost gauge is gone and has ${width.toFixed(0)} px beside its plan`] : out;
  });

/** A width of the window, in CSS px. */
const NARROW_ONLY = 806;

let browser: Browser;
/** The keys' boxes of a view with a sensor and no plate, by the size of the window. */
const keys = new Map<string, unknown>();
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const open = async (state: string, width: number, height: number): Promise<Awaited<ReturnType<typeof openRider>>> => {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...STATES[state].open });
  await STATES[state].stage(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  return f;
};

describe("the readings, the sensor plate and the gauges", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    for (const state of Object.keys(STATES)) {
      if (ONLY && !ONLY.test(`${state}-${size}`)) continue;
      it(`${state}-${size}`, async () => {
        if (!keys.has(size)) {
          const f = await open("sensors-heart", width, height);
          keys.set(size, (await measureRider(f.page, 100, null)).keys);
          await f.context.close();
        }
        const f = await open(state, width, height);
        const was = await measureRider(f.page, 100, null);
        assert.deepEqual(was.problems.filter((p) => !TAIL.test(p)), [], "at 100 %");
        assert.deepEqual(was.keys, keys.get(size), "the keys' boxes");
        const fit = await fitted(f.page);
        if (fit) {
          assert.deepEqual(fit.steps, fit.all.slice(0, fit.steps.length), "a step is taken before an earlier one");
          assert.deepEqual(fit.idle, [], "a step that was not needed");
        }
        const problems = (await lostGauges(f.page)).map((p) => `100 %: ${p}`);
        for (const percent of TEXT) {
          await riderText(f.page, percent);
          problems.push(...(await lostGauges(f.page)).map((p) => `${percent} %: ${p}`));
          problems.push(...largeProblems(was, await measureRider(f.page, percent, was), percent).map((p) => `${percent} %: ${p}`));
        }
        assert.deepEqual(problems, []);
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }

  // The zone, the countdown and a plate's heading are what a rider looks at: none is smaller than it was
  // before the readings gave way to a plate (the design review of #1372), and a hint goes before a next row.
  for (const [state, [width, height], percent, least] of [
    ["sensors-both", [844, 390], 150, { zone: 1.5, count: 1.5 }],
    ["sensors-both", [844, 390], 200, { zone: 1.5, count: 1.5 }],
    ["sensors-failed", [360, 640], 150, { zone: 1.5, count: 1.25, head: 1.5 }],
    ["sensors-choosing", [360, 640], 150, { zone: 1.5, count: 1.25, head: 1.5 }],
    ["sensors-missing", [844, 390], 200, { zone: 1.5, count: 1.5, rows: 2, hint: 0 }],
  ] as const) {
    it(`${state}, ${width} x ${height}, ${percent} %: the zone, the countdown and a heading keep their size, and a next row its place`, async () => {
      const f = await open(state, width, height);
      const read = (): Promise<Record<string, number>> =>
        f.page.evaluate(() => {
          const drawn = (s: string): Element[] => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
          const px = (s: string): number => parseFloat(getComputedStyle(drawn(s)[0] ?? document.body).fontSize);
          return { zone: px(".gel-num"), count: px(".count"), head: px(".splate .h"), rows: drawn(".next").length, hint: drawn(".hint").length };
        });
      const was = await read();
      await riderText(f.page, percent);
      const now = await read();
      for (const [what, n] of Object.entries(least)) {
        const got = what === "rows" || what === "hint" ? now[what] : now[what] / was[what];
        assert.ok(what === "hint" ? got === n : got > n - 0.02, `${what}: ${got.toFixed(2)}, ${n} wanted`);
      }
      await f.context.close();
    });
  }

  // With no line and no plate the next rows are not enough for the longest class (issue #1385).
  for (const [width, height] of [[360, 640], [375, 667]]) {
    it(`sensors-worst, ${width} x ${height}: the effort is no higher than its place`, async () => {
      const f = await open("sensors-worst", width, height);
      const over = await f.page.$eval(".effort", (e) => e.scrollHeight - e.clientHeight);
      assert.ok(over <= 0, `${over} px too high`);
      await f.context.close();
    });
  }

  // The cadence has no plan and no gauge (issue #1371).
  for (const state of ["sensors-both", "sensors-both-choosing", "sensors-both-failed", "sensors-both-lost-strap", "sensors-second-lost"]) {
    it(`${state}, 640 x 360: the cadence is level with its label, and 3 px clear of the tick over it`, async () => {
      const f = await open(state, 640, 360);
      const { off, clear } = await f.page.evaluate(() => {
        const pen = document.createElement("canvas").getContext("2d")!;
        /** The top and the bottom of the letters of `e`, as they are drawn. */
        const ink = (e: Element): readonly [number, number] => {
          const node = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(node);
          const [box, css] = [range.getBoundingClientRect(), getComputedStyle(node.parentElement!)];
          pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          const m = pen.measureText(node.textContent!);
          const base = box.top + (m.fontBoundingBoxAscent * box.height) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
          return [base - m.actualBoundingBoxAscent, base + m.actualBoundingBoxDescent];
        };
        const solo = document.querySelector(".effort .rd.solo")!;
        const [digits, label] = [ink(solo.querySelector(".n")!), ink(solo.closest(".m")!.querySelector(".lbl")!)];
        const over = [...document.querySelectorAll(".effort .gauge .mark")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().bottom);
        return { off: (digits[0] + digits[1] - label[0] - label[1]) / 2, clear: digits[0] - Math.max(...over) };
      });
      assert.ok(Math.abs(off) <= 1, `the cadence is ${off.toFixed(1)} px off its label`);
      assert.ok(clear >= 3, `${clear.toFixed(1)} px under the tick`);
      await f.context.close();
    });
  }

  it("a gauge under its measure stays there while only the digits change", async () => {
    // At this width there is room for a gauge beside narrow digits and none beside wide ones.
    const f = await open("sensors-both", NARROW_ONLY, 390);
    const under = async (watts: number): Promise<boolean> => {
      await notify(f.page, BIKE.id, 0x2ad2, bikeBytes(watts, 91));
      await tick(1500)(f);
      return f.page.evaluate(() => {
        const [gauge, plan] = [".gauge", ".ev"].map((s) => document.querySelector(`.effort .m ${s}`)!.getBoundingClientRect());
        return gauge.top >= plan.bottom - 1;
      });
    };
    assert.deepEqual([await under(91), await under(1111), await under(1000), await under(1111), await under(91)], [false, false, true, true, false]);
    await f.context.close();
  });
});
