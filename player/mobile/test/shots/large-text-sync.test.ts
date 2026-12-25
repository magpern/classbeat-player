// A sync that changes the class list an instructor has scrolled, with large text
// (issue #1370; docs/design/app.md, "Large text on the app's pages"): what is on the screen stays where
// it is, with a finger on it and without. Every class has the same name, length and songs, so that no
// words tell one row from another. Built as shipped, in headless Chrome. No device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { buildSite, launchChrome, openPhonePage, settle } from "./phone-page.ts";
import { PLATFORMS } from "./rider-page.ts";

interface Row {
  readonly id: string;
  readonly title: string;
  readonly minutes: number;
  readonly songs: number;
  readonly source: string;
  readonly notUpdated?: true;
}
const row = (n: number): Row => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, title: "Spin class", minutes: 45, songs: 11, source: "none" });
// Enough that a screen of rows stays below the one read, so no change can bring the page's end into it.
const ROWS = Array.from({ length: 16 }, (_, i) => row(i + 1));
const old = (rows: readonly Row[], i: number): Row[] => rows.map((r, k) => (k === i ? { ...r, notUpdated: true as const } : r));
/** The list after the sync, by the row `at` that is read on the screen. */
const CHANGES: Readonly<Record<string, (at: number) => readonly Row[]>> = {
  "the last row changes": () => old(ROWS, 15),
  "the first row changes": () => old(ROWS, 0),
  "the row on the screen changes": (at) => old(ROWS, at),
  "a row is added at the top": () => [row(20), ...ROWS],
  "a row is added at the end": () => [...ROWS, row(20)],
  "a row above is removed": () => ROWS.filter((_, i) => i !== 1),
  "the row above the one read is removed": (at) => ROWS.filter((_, i) => i !== at - 1),
  "a row below is removed": () => ROWS.filter((_, i) => i !== 15),
};

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

/** Two rendering steps (web/test/lib/text-size.ts): the page's clock is paused, so no frame callback comes. */
const frames = (page: Page): Promise<void> =>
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
/** Where the `n`th row is on the screen, found again by its place in the list. */
const top = (page: Page, n: number): Promise<number> => page.evaluate((i) => document.querySelectorAll(".rows .key")[i]!.getBoundingClientRect().top, n);

for (const [app, platform] of PLATFORMS) {
  for (const [what, changed] of Object.entries(CHANGES)) {
    test(`${app}, ${what}: the scrolled list stays where it was`, async () => {
      const wrong: string[] = [];
      for (const size of [[390, 844], [360, 640], [640, 360]] as const) {
        for (const percent of [130, 200]) {
          for (const finger of [false, true]) {
            const list = { classes: ROWS, status: "synced" };
            const p = await openPhonePage(browser, site.dir, "instructor.html", size, { listClasses: list, syncNow: list }, platform, "", true);
            await settle(p.page);
            await p.page.evaluate((s) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${s}%`), percent);
            await frames(p.page);
            // The sixth row, a little under the top of the screen.
            const at = 5;
            await p.page.evaluate((i) => scrollTo(0, document.querySelectorAll(".rows .key")[i]!.getBoundingClientRect().top + scrollY - 20), at);
            await frames(p.page);
            const before = await top(p.page, at);
            const touch = finger ? await p.page.context().newCDPSession(p.page) : null;
            await touch?.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: size[0] / 2, y: before + 20 }] });
            const next = changed(at);
            await p.page.evaluate((classes) => {
              (window as unknown as { __answers: Record<string, unknown> }).__answers.listClasses = { classes, status: "synced" };
              document.dispatchEvent(new Event("visibilitychange"));
            }, next);
            await settle(p.page);
            await frames(p.page);
            assert.equal(await p.page.locator(".rows .key").count(), next.length, "the new list is shown");
            const moved = (await top(p.page, next.findIndex((r) => r.id === ROWS[at]!.id))) - before;
            if (Math.abs(moved) > 1) wrong.push(`${size.join("x")} at ${percent} %${finger ? ", finger down" : ""}: moved ${Math.round(moved)} px`);
            await touch?.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
            await p.close();
          }
        }
      }
      assert.deepEqual(wrong, []);
    });
  }
}
