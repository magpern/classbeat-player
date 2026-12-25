// The sensors sheet is whole (issue #1371; docs/design/rider.md, "The sensors sheet"): in every state, both
// ways up, at the phones' sizes that rider-large-text.test.ts leaves out, with the phone's text at 100, 130,
// 150 and 200 %. No text is under a key or breaks inside a word that a line of its own would hold, and every
// key is whole. On the fake site and live process, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("sensors-sheet-667x375") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { LARGE_STATES, largeProblems, measureRider, riderText } from "../lib/rider-large-text.ts";
import { tick } from "../lib/rider-sensor-stages.ts";
import { STRAP, drop } from "../lib/sensor-fake.ts";

const SIZES = [[375, 667], [412, 915], [430, 932], [667, 375], [740, 360], [915, 412], [932, 430]] as const;
const TEXT = [130, 150, 200] as const;
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const SHEETS = Object.entries(LARGE_STATES).filter(([, def]) => def.sheet);

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const open = async (state: string, width: number, height: number): Promise<RiderFake> => {
  const def = LARGE_STATES[state as keyof typeof LARGE_STATES];
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...def.open });
  await def.stage(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  return f;
};
/** The keys that are lower than 64 px, or not whole inside their row and the page's width. */
const cutKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main .key")]
      .filter((k) => {
        const [r, row] = [k, k.closest(".dev") ?? document.querySelector("main")!].map((e) => e.getBoundingClientRect());
        return r.height < 63.5 || k.scrollHeight > k.clientHeight + 1 || r.left < row.left || r.right > row.right || r.top < row.top || r.bottom > row.bottom;
      })
      .map((k) => `the key "${k.textContent}" is not whole`),
  );
const keys = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll("main .key")].map((k) => { const r = k.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(" "); }));

describe("the sensors sheet is whole", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [state] of SHEETS) for (const [width, height] of SIZES) {
    const id = `${state}-${width}x${height}`;
    if (ONLY && !ONLY.test(id)) continue;
    it(id, async () => {
      const f = await open(state, width, height);
      const was = await measureRider(f.page, 100, null);
      const problems = [...was.problems, ...(await cutKeys(f.page))].map((p) => `100 %: ${p}`);
      for (const percent of TEXT) {
        await riderText(f.page, percent);
        problems.push(...[...largeProblems(was, await measureRider(f.page, percent, was), percent), ...(await cutKeys(f.page))].map((p) => `${percent} %: ${p}`));
      }
      assert.deepEqual(problems, []);
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }

  it("sideways the whole sheet is on the screen with two sensors, and no key moves when one is lost", async () => {
    for (const [width, height] of [[640, 360], [844, 390]] as const) {
      const f = await open("sensors-sheet", width, height);
      const was = await keys(f.page);
      const end = await f.page.evaluate(() => document.querySelector("[data-action=done]")!.getBoundingClientRect().bottom);
      assert.ok(end <= height, `Done ends at ${end} of ${height} px`);
      await drop(f.page, STRAP.id);
      await tick()(f);
      await f.page.waitForSelector("[data-action=reconnect_sensor]");
      assert.deepEqual(await keys(f.page), was);
      await f.context.close();
    }
  });

  it("at 100 % a sheet with its keys under the names stays where it is scrolled to when a sensor is lost, and when it is fitted again", async () => {
    for (const [width, height] of [[740, 360], [844, 390]] as const) {
      const f = await open("sensors-worst-sheet", width, height);
      const at = (): Promise<number[]> => f.page.evaluate(() => [scrollY, document.querySelector("[data-action=done]")!.getBoundingClientRect().top].map(Math.round));
      assert.ok(await f.page.evaluate(() => (scrollTo(0, 1e4), scrollY > 20 && !!document.querySelector(".devs.under"))), "it is scrolled, with its keys under the names");
      await tick()(f);
      const was = await at();
      await f.page.evaluate(() => document.querySelector<HTMLElement>("[data-action=done]")!.style.setProperty("color", "inherit"));
      await tick()(f);
      assert.deepEqual(await at(), was, "fitted again");
      await drop(f.page, "garmin");
      await tick()(f);
      await f.page.waitForSelector(".dev.lost ~ .dev.lost");
      assert.deepEqual(await at(), was, "a sensor is lost");
      await f.context.close();
    }
  });
});
