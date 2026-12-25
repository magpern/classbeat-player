// The join page opened without a code, at large text (issue #1375; docs/design/rider.md, "Large text"):
// a typed code is whole in its field, without and with the field's error, at the phones' sizes both ways
// up, and the page keeps the pages' large-text rules. On the fake site and live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { cutLetters } from "../lib/letters.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import { largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";
import { CLASS_SIZES, joinWith } from "../lib/rider-stages.ts";

const TEXT = [125, 130, 150, 175, 200] as const;
/** The widest code of the alphabet, and one as wide that is refused. */
const CASES = { typed: "WWWW-WWWW", refused: "WWWW-WWWA" } as const;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the typed class code at large text", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [name, code] of Object.entries(CASES)) {
    for (const [width, height] of CLASS_SIZES) {
      it(`${name}-${width}x${height}`, async () => {
        const f = await openRider(browser, { width, height, clock: true, mobile: true, hash: "" });
        if (name === "typed") await f.page.fill("#rider-code", code);
        else {
          await joinWith({ code })(f);
          await f.page.waitForSelector("#rider-code-error");
        }
        await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
        const field = (): Promise<{ value: string; over: number; size: number }> =>
          f.page.locator("#rider-code").evaluate((i: HTMLInputElement) => ({ value: i.value, over: i.scrollWidth - i.clientWidth, size: parseFloat(getComputedStyle(i).fontSize) }));
        const ordinary = await field();
        const was = await measureRider(f.page, 100, null);
        const problems: string[] = [];
        for (const percent of TEXT) {
          await riderText(f.page, percent);
          const at = await field();
          assert.equal(at.value, code);
          if (at.over > 0) problems.push(`${percent} %: the code is ${at.over} px wider than its field`);
          if (at.size < ordinary.size) problems.push(`${percent} %: the code is ${at.size} px, ${ordinary.size} at 100 %`);
          problems.push(...[...largeProblems(was, await measureRider(f.page, percent, was), percent), ...(await cutLetters(f.page))].map((p) => `${percent} %: ${p}`));
        }
        assert.deepEqual(problems, []);
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }
});
