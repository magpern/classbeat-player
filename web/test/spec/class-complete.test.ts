// "Class complete" stands in its place at every text size (issue #1359): its lines at the line height
// of a name, 1 px over the top of the gel's words, the time one gap and 1 px under it, and nothing cuts
// its letters. The companion and the rider page on their fakes, offline.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { MANUAL, openAt } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import { observed } from "../lib/text-size.ts";
import { openRider } from "../lib/rider-fake.ts";
import { JOINED, RUN, inClass, variant } from "../lib/rider-stages.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360]] as const;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const stands = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const [txt, name, time] = [".gel.blank .gel-txt", ".gel.blank .gel-name", ".gel.blank .gel-tg"].map((s) => document.querySelector<HTMLElement>(s)!);
    const s = getComputedStyle(name);
    const box = name.getBoundingClientRect();
    const line = 0.95 * parseFloat(s.fontSize);
    const out: string[] = [];
    const off = (what: string, is: number, wanted: number): void => void (Math.abs(is - wanted) > 0.5 && out.push(`${what}: ${is.toFixed(1)} px, not ${wanted.toFixed(1)}`));
    off("the name under the top of the gel's words", box.top - txt.getBoundingClientRect().top, -1);
    off("the name's height", box.height, Math.round(box.height / line) * line);
    off("the time's place", time.getBoundingClientRect().top - txt.getBoundingClientRect().top, Math.round(box.height / line) * line + parseFloat(getComputedStyle(txt).rowGap) + 1);
    if (s.overflowY !== "visible") out.push("the name's box cuts it");
    return out;
  });

describe("Class complete stands in its place", () => {
  for (const [width, height] of SIZES) {
    for (const percent of [100, 130, 150, 200] as const) {
      it(`the companion, ${width}x${height}, ${percent} %`, async () => {
        const f = await openAt(browser, width, height, percent, MANUAL);
        f.live.send({ ...MANUAL, seq: 100_000, status: "ended", allowed: [] });
        await f.page.waitForSelector(".gel.blank");
        assert.deepEqual(await stands(f.page), []);
        await f.context.close();
      });

      it(`the rider page, ${width}x${height}, ${percent} %`, async () => {
        const f = await openRider(browser, { width, height, clock: true, mobile: true, answers: [JOINED] });
        await inClass(variant(RUN, { status: "ended" }))(f);
        await f.page.waitForSelector(".gel.blank");
        // The finished view has no running time for textSize (lib/text-size.ts) to read: the name itself.
        const size = (): Promise<number> => f.page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".gel.blank .gel-name")!).fontSize));
        const before = await size();
        await f.page.evaluate((p) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`), percent);
        await observed(f.page);
        if (percent !== 100) assert.notEqual(await size(), before, "the text kept its size: the case shows nothing");
        assert.deepEqual(await stands(f.page), []);
        await f.context.close();
      });
    }
  }
});
