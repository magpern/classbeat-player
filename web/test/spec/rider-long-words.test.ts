// The rider's class view with names that are one long word (issue #1369; docs/design/rider.md, "Large
// text"). A sensor's name in the plate's detail and a zone's name break where they are too wide for
// their line, and the view is fitted as they are drawn: the plate stays 7.5 px or more above the keys and
// nothing is over anything else. At 100, 130, 150 and 200 %. And the longest readings with a plate under them,
// at the ordinary size, where a planned value gives up its unit. On the fake site, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("KICKR_BIKE_SHIFT_4F2E8C21A0, 667 x 375") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";
import { another, connect, tick } from "../lib/rider-sensor-stages.ts";
import { IN, NICK24, RUN, WORST, at, inClass } from "../lib/rider-stages.ts";
import type { State } from "../lib/rider-stages.ts";
import { BIKE, STRAP, bikeBytes, drop, hrBytes, notify } from "../lib/sensor-fake.ts";
import type { FakeDevice } from "../lib/sensor-fake.ts";

const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const bike = (name: string): FakeDevice => ({ ...BIKE, id: "word", name });
const ID = "KICKR_BIKE_SHIFT_4F2E8C21A0";
const W29 = "W".repeat(29);

/** The class with every zone called `name`. */
const zones = (state: State, name: string): State => {
  const s = structuredClone(state) as State & { now: { zone: { name: string } } | null; next: { zone: { name: string } }[] };
  for (const { zone } of [...(s.now ? [s.now] : []), ...s.next]) zone.name = name;
  return s;
};
const SIZES = [[375, 667], [390, 844], [640, 360], [667, 375], [690, 390], [712, 400], [732, 412]] as const;
const CLASSES: readonly (readonly [name: string, state: State, nickname: string])[] = [["ordinary class", RUN, "Anna"], ["longest class", WORST, NICK24]];

interface Case {
  readonly name: string;
  readonly state: State;
  readonly nickname: string;
  /** The sensors, the last of them lost. */
  readonly sensors: readonly FakeDevice[];
  readonly sizes: readonly (readonly [number, number])[];
  readonly text: readonly number[];
}
const CASES: readonly Case[] = [
  ...[ID, W29].flatMap((word) => CLASSES.map(([name, state, nickname]) => ({ name: `${word}, ${name}`, state, nickname, sensors: [STRAP, bike(word)], sizes: SIZES, text: [130, 150, 200] }))),
  ...["Sweetspot_Intervals_4x8", "W".repeat(24), "W".repeat(80)].map((word) => ({ name: `zone ${word}`, state: zones(RUN, word), nickname: "Anna", sensors: [STRAP, BIKE], sizes: [[375, 667], [390, 844], [667, 375], [844, 390]] as const, text: [130, 150, 200] })),
  // The plan's unit goes at the ordinary size (readings-fit.ts).
  { name: "a second bike", state: WORST, nickname: NICK24, sensors: [STRAP, BIKE, bike("Garmin Rally 0042")], sizes: [[390, 740], [400, 860]], text: [] },
];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const open = async (c: Case, width: number, height: number): Promise<RiderFake> => {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
  await inClass(c.state, true, c.nickname)(f);
  for (const [i, d] of c.sensors.entries()) await (i ? another : connect)(d)(f);
  await notify(f.page, STRAP.id, 0x2a37, hrBytes(230));
  await notify(f.page, c.sensors[1].id, 0x2ad2, bikeBytes(1999, 199));
  await tick()(f);
  await drop(f.page, c.sensors[c.sensors.length - 1].id);
  await tick()(f);
  await at(f, ".splate");
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  return f;
};

/** The word breaks where it is too wide, and nothing else does. */
const breaks = (c: Case, problem: string): boolean => [...c.sensors.map((d) => `${d.name}.`), (c.state.now as { zone: { name: string } } | null)?.zone.name].some((w) => problem.endsWith(` broken: "${w}"`));

describe("the rider's class view with a name that is one long word", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const c of CASES) for (const [width, height] of c.sizes) {
    const id = `${c.name}, ${width} x ${height}`;
    if (ONLY && !ONLY.test(id)) continue;
    it(id, async () => {
      const f = await open(c, width, height);
      const was = await measureRider(f.page, 100, null);
      const problems = [...was.problems, ...was.room].map((p) => `100 %: ${p}`);
      for (const percent of c.text) {
        await riderText(f.page, percent);
        problems.push(...largeProblems(was, await measureRider(f.page, percent, was), percent).map((p) => `${percent} %: ${p}`));
      }
      assert.deepEqual(problems.filter((p) => !breaks(c, p)), []);
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }
});
