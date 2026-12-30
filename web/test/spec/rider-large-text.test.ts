// The rider page holds together at large text (issue #1363; docs/design/rider.md, "Large text"):
// every state of the rider page's checks and its sensors' checks, the pages too, at the four sizes and
// with the phone's text at 130, 150 and 200 %, against the same view at 100 %. Each case writes a
// PNG to screenshots/rider-large-text/. On the fake site and live process, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("running-390x844") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import riderChecks from "./page/rider-checks.js";
import { WEB_DIR, newPage } from "../lib/browser.ts";
import { checkCompanion } from "../lib/companion-measure.ts";
import { cutLetters } from "../lib/letters.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import { LARGE_STATES, largeProblems, measureRider, otherRows, riderText } from "../lib/rider-large-text.ts";
import { plateAboveKeys } from "../lib/rider-sensor-stages.ts";
import { CLASS_SIZES } from "../lib/rider-stages.ts";

const TEXT = [130, 150, 200] as const;
const SHOTS = join(WEB_DIR, "screenshots", "rider-large-text");
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;

/** What the class view shows at 100 %, and at no larger text: the tail of a "p" at most 1 px into the plate below it. */
const ORDINARY: Readonly<Record<string, { readonly what: string; readonly most: number }>> = {
  "running-lost-pod-844x390": { what: 'over each other: "steps/min" and the splate "Sensor lostLife Fitness "', most: 1 },
};
const ordinary = (id: string, problem: string): boolean => {
  const o = ORDINARY[id];
  const px = /^(.*) \((\d+\.\d) px\)$/.exec(problem);
  return !!o && !!px && px[1] === o.what && Number(px[2]) <= o.most;
};
/**
 * What the companion's check reads wrongly: it asks which element is at a point, and the zone numeral's
 * empty line box reaches above the gel there. The line's ink and the gel's drawn box are held apart by
 * rider-large.js ("over each other").
 */
const LINE_BOX: Readonly<Record<string, string>> = {
  "no-wake-390x844-200": 'label "Set your screen to stay on": covered by gel z4',
};

let browser: Browser;
before(async () => {
  browser = await launchOffline();
  mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  await browser.close();
});

describe("the rider page at large text", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [state, def] of Object.entries(LARGE_STATES)) {
    for (const [width, height] of CLASS_SIZES) {
      const id = `${state}-${width}x${height}`;
      if (ONLY && !ONLY.test(id)) continue;
      it(id, async () => {
        const f = await openRider(browser, { width, height, clock: true, mobile: true, ...def.open });
        const probe = await newPage(browser, { width: 100, height: 100 });
        await def.stage(f);
        await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
        const page = (await f.page.locator("main.run").count()) === 0;
        const was = await measureRider(f.page, 100, null);
        // The pages are held to their own rules at larger text; at 100 % they are as their pictures are, but for the sensors sheet (issue #1371).
        if (!page || def.sheet) assert.deepEqual([...was.problems, ...was.room].filter((p) => !ordinary(id, p)), [], "at 100 %");
        const problems: string[] = [];
        for (const percent of TEXT) {
          await riderText(f.page, percent);
          const at = await measureRider(f.page, percent, was);
          const checked = await checkCompanion(f.page, probe, width, height, { run: riderChecks, form: page });
          writeFileSync(join(SHOTS, `${id}-${percent}.png`), page ? await f.page.screenshot({ fullPage: true }) : checked.png);
          problems.push(...[...largeProblems(was, at, percent), ...otherRows(checked.rows, page).filter((p) => p !== LINE_BOX[`${id}-${percent}`])].map((p) => `${percent} %: ${p}`));
          problems.push(...(await cutLetters(f.page)).map((p) => `${percent} %: ${p}`));
          await plateAboveKeys(f);
        }
        assert.deepEqual(problems, []);
        // Back at the ordinary size, the view is as it was.
        await riderText(f.page, 100);
        const back = await measureRider(f.page, 100, null);
        assert.deepEqual([back.texts, back.keys], [was.texts, was.keys], "back at 100 %");
        assert.deepEqual(f.errors, []);
        await probe.context().close();
        await f.context.close();
      });
    }
  }
});
