// The rider page at the window and text sizes between the ones rider-large-text.test.ts looks at
// (issue #1363; docs/design/rider.md, "Large text"): every state is held to the same rules against the
// same view at 100 %, so nothing is held a step smaller than it needs at a size no picture shows. What
// a view shows at 100 % already is not looked at here. On the fake site and live process, with a
// paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("running-375x667") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import { LARGE_STATES, largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";

const SIZES = [[375, 667], [412, 915], [430, 932], [740, 360], [915, 412]] as const;
const TEXT = [105, 115, 140, 170, 190] as const;
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the rider page at the sizes in between", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [state, def] of Object.entries(LARGE_STATES)) {
    for (const [width, height] of SIZES) {
      const id = `${state}-${width}x${height}`;
      if (ONLY && !ONLY.test(id)) continue;
      it(id, async () => {
        const f = await openRider(browser, { width, height, clock: true, mobile: true, ...def.open });
        await def.stage(f);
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
