// A change of the system's text size, as Android's web view makes it with `textZoom`: every text is
// drawn at another size and the page is told of nothing, no `resize` and no font load. Chrome does
// the same from `text-size-adjust` in a phone's view (a context with `isMobile`), and only there.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/**
 * Two rendering steps in which every ResizeObserver made before has had its say: a new observer is
 * told after the older ones, in the same step. Not a timer or a frame callback, which the rider
 * page's paused clock holds back.
 */
export const observed = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (let k = 0; k < 2; k++) {
      await new Promise<void>((done) => {
        const o = new ResizeObserver(() => {
          o.disconnect();
          done();
        });
        o.observe(document.body);
      });
    }
  });

/** The page's text at `percent` of its ordinary size. */
export async function textSize(page: Page, percent: number): Promise<void> {
  const size = (): Promise<number> => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".run .count, .room .gel-num")!).fontSize));
  const before = await size();
  await page.evaluate((p) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`), percent);
  await observed(page);
  assert.notEqual(await size(), before, "the text kept its size: the view is no phone's, and the case shows nothing");
}
