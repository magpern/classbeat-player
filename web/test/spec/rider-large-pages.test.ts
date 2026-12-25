// The rider's pages without the class at large text (docs/design/rider.md, "Large text"): a text that is too
// wide for its place makes only itself smaller, and none over or under it. Every page state at the screen of
// a tablet, and the waiting page while the phone reconnects at the phones' sizes too, with the phone's text
// at 130, 150 and 200 %. On the fake site and live process, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("waiting-reconnecting-360x640") matches
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";
import { CLASS_SIZES } from "../lib/rider-stages.ts";
import { RIDER_STATES } from "../lib/rider-states.ts";

const TEXT = [130, 150, 200] as const;
const TABLET = [1024, 768] as const;
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const PAGES = ["enter", "went-wrong", "away", "joining", "not-joined", "no-connection", "waiting", "removed", "ended"];

/** The waiting page while the phone reconnects: its plate holds one long word. */
const reconnecting = async (f: RiderFake): Promise<void> => {
  await RIDER_STATES.waiting.stage(f);
  f.live.refuse = true;
  await f.live.close(1006);
  await f.page.waitForSelector("main.page >> text=Reconnecting");
};
const CASES = [
  ...PAGES.map((state) => ({ state, stage: RIDER_STATES[state].stage, open: RIDER_STATES[state].open, sizes: [TABLET] })),
  { state: "waiting-reconnecting", stage: reconnecting, open: RIDER_STATES.waiting.open, sizes: [...CLASS_SIZES, TABLET] },
];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the rider's pages at large text", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const { state, stage, open, sizes } of CASES) {
    for (const [width, height] of sizes) {
      const id = `${state}-${width}x${height}`;
      if (ONLY && !ONLY.test(id)) continue;
      it(id, async () => {
        const f = await openRider(browser, { width, height, clock: true, mobile: true, ...open });
        await stage(f);
        await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
        const was = await measureRider(f.page, 100, null);
        const problems: string[] = [];
        for (const percent of TEXT) {
          await riderText(f.page, percent);
          problems.push(...largeProblems(was, await measureRider(f.page, percent, was), percent).map((p) => `${percent} %: ${p}`));
        }
        assert.deepEqual(problems, []);
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }
});
