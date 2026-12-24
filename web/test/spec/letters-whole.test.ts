// The letters of a zone name, a next zone's name and a class title are whole where the box cuts
// them (issue #1359): descenders and the rings of accented capitals, on the companion's class view
// at every text size, on the rider page, on the room screen and on the web player page. Nothing of a
// line past the clamp shows either. The pages on their fakes and the room screen's fixtures, offline.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { harnessUrl, newPage, settle } from "../lib/browser.ts";
import { MANUAL, openAt, send } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import { CLASS_ID, classScript, openPlay } from "../lib/play-fake.ts";
import { WORST_DOC, opened } from "../lib/play-states.ts";
import { NAMES as CUT_AT, cutLetters } from "../lib/letters.ts";
import { openRider } from "../lib/rider-fake.ts";
import { JOINED, RUN, inClass, variant } from "../lib/rider-stages.ts";

/** One that needs more than two lines, one that takes the larger type, and Swedish capitals. */
const NAMES = ["Sustained threshold climb with standing surges, gentle spinning in between, gpy", "Easy spinning, gpy", "Återhämtning på platt"];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the letters of a name are whole where its box cuts them", () => {
  for (const [width, height] of [[390, 844], [844, 390], [360, 640], [640, 360]] as const) {
    for (const percent of [100, 130, 150, 200] as const) {
      it(`the companion, ${width}x${height}, ${percent} %`, async () => {
        const f = await openAt(browser, width, height, percent, MANUAL);
        const problems: string[] = [];
        for (const name of NAMES) {
          const zone = { number: 4, name };
          const next = (MANUAL.next as object[]).map((n) => ({ ...n, zone }));
          await send(f, { ...MANUAL, now: { ...(MANUAL.now as object), zone }, next });
          problems.push(...(await cutLetters(f.page)));
        }
        // "Class complete" has descenders too.
        f.live.send({ ...MANUAL, seq: 100_000, status: "ended", allowed: [] });
        await f.page.waitForSelector(".gel.blank");
        problems.push(...(await cutLetters(f.page)));
        assert.deepEqual(problems, []);
        await f.context.close();
      });
    }

    it(`the rider page, ${width}x${height}`, async () => {
      const problems: string[] = [];
      for (const name of NAMES) {
        const f = await openRider(browser, { width, height, clock: true, answers: [JOINED] });
        const zone = { number: 4, name, effort: { ftpPct: [88, 94], hrmaxPct: [85, 92], rpe: [7, 8] } };
        const next = (RUN.next as object[]).map((n) => ({ ...n, zone }));
        await inClass(variant(RUN, { now: { ...(RUN.now as object), zone }, next }))(f);
        problems.push(...(await cutLetters(f.page)));
        await f.context.close();
      }
      assert.deepEqual(problems, []);
    });
  }

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    it(`the web player page before the start, ${width}x${height}`, async () => {
      const problems: string[] = [];
      for (const name of NAMES) {
        const doc = { ...WORST_DOC, class: { ...WORST_DOC.class, title: name }, zone_scale: WORST_DOC.zone_scale.map((z) => ({ ...z, name })) };
        const site = await openPlay(browser, { width, height, hash: `#${CLASS_ID}`, script: classScript(doc as typeof WORST_DOC) });
        await opened(site.page);
        problems.push(...(await cutLetters(site.page)));
        await site.context.close();
      }
      assert.deepEqual(problems, []);
    });
  }

  for (const [width, height] of [[1920, 1080], [1280, 1024], [1024, 768]] as const) {
    it(`the room screen, ${width}x${height}`, async () => {
      const page = await newPage(browser, { width, height });
      const problems: string[] = [];
      for (const fixture of ["running", "before-start", "worst-running", "worst-wide", "worst-before-start", "worst-wide-before-start"]) {
        await page.goto(harnessUrl(fixture));
        await settle(page);
        await page.evaluate(() => document.fonts.ready);
        await settle(page);
        // At 3:2 and narrower a four-line cue has the next row over it, 1 vh clear (room-2d.md,
        // "Measured"): there the next name's box stays that of its line.
        const overCue = width / height <= 1.5 && (await page.locator(".cue.four").count()) > 0;
        problems.push(...(await cutLetters(page, overCue ? ".gel-name, .intro h1" : CUT_AT)).map((p) => `${fixture}: ${p}`));
      }
      assert.deepEqual(problems, []);
      await page.context().close();
    });
  }
});
