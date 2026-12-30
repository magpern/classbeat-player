// The line under the readings that says where to add a number is advice: it is left out before a
// further next row is (issue #1385; docs/design/rider.md, "Fitting steps"). At ten sizes and with the
// phone's text at 100, 130, 150 and 200 %, wherever such a line stands and a further next row is left
// out, the view has no room for that row without the line either. And a next row comes back once a
// line is left out, or goes from the view. On the fake site, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("sensors-worst-no-numbers-360x640") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { riderText } from "../lib/rider-large-text.ts";
import { connect, tick } from "../lib/rider-sensor-stages.ts";
import { SENSOR_STATES } from "../lib/rider-sensor-states.ts";
import { IN, RUN, then } from "../lib/rider-stages.ts";
import type { StateDef } from "../lib/rider-stages.ts";
import { STRAP, hrBytes, notify } from "../lib/sensor-fake.ts";

const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;
const SIZES = [[360, 640], [375, 667], [390, 844], [412, 732], [430, 932], [640, 360], [667, 375], [732, 412], [844, 390], [932, 430]] as const;
const TEXT = [100, 130, 150, 200] as const;

/** A maximum heart rate and no FTP: the line under the readings is the one about watts and beats. */
const NO_FTP: StateDef = {
  open: IN,
  stage: then(
    async (f) => {
      await f.page.fill("#rider-nickname", "Anna");
      await f.page.fill("#rider-hrmax", "185");
      await f.page.click("[data-action=join]");
      await f.page.clock.runFor(100);
      await f.live.ready();
      f.live.send(RUN);
      await f.page.waitForSelector(".run");
    },
    connect(STRAP),
    async (f) => notify(f.page, STRAP.id, 0x2a37, hrBytes(150)),
    tick(),
  ),
};
const CASES: Readonly<Record<string, StateDef>> = {
  "sensors-no-numbers": SENSOR_STATES["sensors-no-numbers"],
  "sensors-both-no-numbers": SENSOR_STATES["sensors-both-no-numbers"],
  "sensors-worst-no-numbers": SENSOR_STATES["sensors-worst-no-numbers"],
  "sensors-no-ftp": NO_FTP,
};

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

async function open(def: StateDef, width: number, height: number): Promise<RiderFake> {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...def.open });
  await def.stage(f);
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  return f;
}

/** The next rows that are shown, and all of them; whether the line is; and whether a row would fit without it. */
const look = (page: Page): Promise<{ rows: number; all: number; hint: boolean; wasted: boolean; kept: boolean }> =>
  page.evaluate(() => {
    const run = document.querySelector<HTMLElement>("main.run")!;
    const shown = (e: Element): boolean => e.getClientRects().length > 0;
    const coming = run.querySelector<HTMLElement>(".coming")!;
    const effort = run.querySelector<HTMLElement>(".effort")!;
    const next = [...coming.querySelectorAll(":scope > .next")];
    const rows = next.filter(shown).length;
    const hint = [...run.querySelectorAll(".sens > .hint")].some(shown);
    let wasted = false;
    if (hint && rows < next.length) {
      const [was, on] = [coming.className, run.className];
      run.classList.add("no-hint");
      // One step of the rows back.
      coming.classList.remove(...(was.includes("fit-L1") ? ["fit-L1", "fit-P1"] : ["fit-L2", "fit-P2"]));
      wasted = run.scrollHeight <= run.clientHeight && effort.scrollHeight <= effort.clientHeight;
      coming.className = was;
      run.className = on;
    }
    const numbers = [...run.querySelectorAll(".count, .sens .rd .n")];
    return { rows, all: next.length, hint, wasted, kept: shown(next[0]!) && numbers.length > 1 && numbers.every(shown) };
  });

describe("the line about the rider's numbers gives way before a next row", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [name, def] of Object.entries(CASES)) {
    for (const [width, height] of SIZES) {
      const title = `${name}-${width}x${height}`;
      if (ONLY && !ONLY.test(title)) continue;
      it(title, async () => {
        const f = await open(def, width, height);
        for (const percent of TEXT) {
          if (percent !== 100) await riderText(f.page, percent);
          const at = await look(f.page);
          assert.ok(at.kept, `at ${percent} %: the first next row or a main number is gone`);
          assert.ok(!at.wasted, `at ${percent} %: the line stands, ${at.rows} of ${at.all} next rows, and one more fits without it`);
        }
        await f.context.close();
      });
    }
  }

  // A line too high for its place with one next row (made so by the test): it is left out, and the rows
  // that went before it come back.
  it("a next row comes back once the line about a silent strap is left out", async () => {
    for (const [width, height] of [[390, 844], [844, 390]]) {
      const f = await open({ ...SENSOR_STATES["sensors-silent-strap"], open: { ...IN, css: ".sens > .hint { padding-bottom: 100vh; }" } }, width, height);
      const at = await look(f.page);
      assert.equal(at.hint, false, `${width} x ${height}: the line stands`);
      assert.ok(at.rows > 1, `${width} x ${height}: ${at.rows} of ${at.all} next rows, none is back`);
      await f.context.close();
    }
  });

});
