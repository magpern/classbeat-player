// What starts a fit of the rider's class view (issue #1369; docs/design/rider.md, "Large text"): anything
// drawn that a fit reads. With a sensor plate up, the page stays open while the instructor goes away, the
// phone's connection drops, and one of two lost sensors is found before its first value. After each
// change the view is whole and is the one a new fit would make, and nothing is fitted twice. At ten
// sizes, with the phone's text at 100, 130, 150 and 200 %. On the fake site, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("both lost, 390 x 844, 150 %") matches
//   SPEC_JOBS=<n>       cases checked at the same time (default 4)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { measureRider, riderText } from "../lib/rider-large-text.ts";
import { another, connect, tick } from "../lib/rider-sensor-stages.ts";
import { IN, NICK24, RUN, WORST, at, inClass } from "../lib/rider-stages.ts";
import type { State } from "../lib/rider-stages.ts";
import { BIKE, STRAP, bikeBytes, drop, hrBytes, notify, sleep } from "../lib/sensor-fake.ts";
import { observed } from "../lib/text-size.ts";

const SIZES = [[360, 640], [375, 667], [390, 844], [412, 732], [430, 932], [640, 360], [667, 375], [732, 412], [844, 390], [932, 430]] as const;
const TEXT = [100, 130, 150, 200] as const;
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

type Change = readonly [what: string, change: (f: RiderFake) => Promise<void>];
const lose = (...ids: string[]) => async (f: RiderFake): Promise<void> => {
  for (const id of ids) await drop(f.page, id);
  await tick()(f);
  await at(f, ".splate");
};
const host = (connected: boolean) => async (f: RiderFake): Promise<void> => {
  f.live.send({ v: 1, type: "host_status", connected });
  await f.page.waitForFunction((is) => (document.querySelector(".count.est") === null) === is, connected, { polling: 50 });
};
/** The phone's connection drops, and comes back with nothing: the countdown is not live. */
const reconnecting = async (f: RiderFake): Promise<void> => {
  f.live.refuse = true;
  await f.live.close(1006);
  await at(f, ".count.est");
};
/** Reconnect is pressed: the bike answers, the strap does not, and neither has said a value. */
const oneFound = async (f: RiderFake): Promise<void> => {
  await sleep(f.page, STRAP.id);
  await f.page.click("[data-action=reconnect_sensor]");
  await tick()(f);
  await f.page.waitForFunction(() => document.querySelectorAll(".m.lost").length === 1, null, { polling: 50 });
  assert.equal(await f.page.locator(".rd.none").count(), 3, "a value came: the case shows nothing");
};

const CASES: readonly (readonly [name: string, state: State, nickname: string, changes: readonly Change[]])[] = [
  ["both lost", RUN, "Anna", [["both are lost", lose(STRAP.id, BIKE.id)], ["the instructor is away", host(false)], ["the instructor is back", host(true)], ["one is found", oneFound]]],
  ["the strap lost", RUN, "Anna", [["the strap is lost", lose(STRAP.id)], ["the instructor is away", host(false)], ["the instructor is back", host(true)], ["the phone reconnects", reconnecting]]],
  ["the longest words", WORST, NICK24, [["the strap is lost", lose(STRAP.id)], ["the phone reconnects", reconnecting]]],
];

/** What the fitting decided. */
const decided = (page: Page): Promise<unknown> =>
  page.evaluate(() => ({
    view: document.querySelector("main")!.className,
    rows: document.querySelector(".coming")!.className,
    sizes: [...document.querySelectorAll("main [data-tier]")].map((e) => `${(e.textContent ?? "").replace(/\d/g, "0")} ${e.getClientRects().length ? getComputedStyle(e).fontSize : "out"}`),
  }));
/** Notes what is drawn at each fit, the digits aside: a fit begins by taking the last one's text size off the view. */
const note = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const off = CSSStyleDeclaration.prototype.removeProperty;
    const seen: string[] = [];
    Object.assign(globalThis, { __fitted: seen });
    CSSStyleDeclaration.prototype.removeProperty = function (name: string) {
      if (name === "--text-scale") seen.push([...document.querySelectorAll("main [data-tier], main .m, main .gauge, main .splate, main .gel, main .key")].map((e) => `${e.className} ${e.textContent}`).join("|").replace(/\d/g, "0"));
      return off.call(this, name);
    };
  });
const fitted = (page: Page): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { __fitted: string[] }).__fitted.splice(0));

describe("the rider's class view is fitted again when what it draws changes", { concurrency: Number(process.env.SPEC_JOBS ?? 4) }, () => {
  for (const [name, state, nickname, changes] of CASES) for (const [width, height] of SIZES) for (const percent of TEXT) {
    const id = `${name}, ${width} x ${height}, ${percent} %`;
    if (ONLY && !ONLY.test(id)) continue;
    it(id, async () => {
      const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
      await inClass(state, true, nickname)(f);
      await connect(STRAP)(f);
      await another(BIKE)(f);
      await notify(f.page, STRAP.id, 0x2a37, hrBytes(163));
      await notify(f.page, BIKE.id, 0x2ad2, bikeBytes(227, 91));
      await tick(1100)(f);
      await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
      await riderText(f.page, percent);
      await note(f.page);
      const problems: string[] = [];
      for (const [what, change] of changes) {
        await fitted(f.page);
        await change(f);
        await observed(f.page);
        const views = await fitted(f.page);
        if (!views.length) problems.push(`${what}: not fitted`);
        if (views.some((v, i) => v === views[i - 1])) problems.push(`${what}: fitted twice for one view`);
        problems.push(...(await measureRider(f.page, percent, null)).problems.map((p) => `${what}: ${p}`));
        const now = await decided(f.page);
        // Another text size and this one again fit the view anew.
        for (const p of [percent + 10, percent]) await riderText(f.page, p);
        assert.deepEqual(now, await decided(f.page), `${what}: a new fit is another`);
      }
      assert.deepEqual(problems, []);
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }
});
