// The companion's class view holds together at large text (issue #1340; companion.md, "Large
// text"): at the four checked sizes, with the phone's text at 130, 150 and 200 %, in manual,
// following, paused, not started and with the resync notice, and with a cue of 120 characters.
// Each case is held to the issue's AC1 to AC6, against the same view at 100 %, and writes a PNG to
// screenshots/companion-large-text/. On the fake live process, with a paused clock.
//   SPEC_ONLY=<regex>   only the cases whose name ("manual-390x844") matches
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { parseInbound } from "../../src/companion/core/wire.ts";
import { WEB_DIR, newPage } from "../lib/browser.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import { checkCompanion } from "../lib/companion-measure.ts";
import { largeText, measureLargeText, problemsOf } from "../lib/companion-large-text.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360]] as const;
/** The larger text sizes; each is compared with 100 %. */
const TEXT = [130, 150, 200] as const;
const TOKEN = `cbp_ctl_${SECRET43}`;
type State = Record<string, unknown>;
const recorded = (name: string): State => examples("companion-state", "valid").find((e) => e.name.endsWith(`/${name}.json`))?.value as State;

/** A recorded state changed, and checked again so every case stays on the contract. */
function variant(base: State, change: State): State {
  const s = { ...base, ...change };
  if (parseInbound(JSON.stringify(s))?.type !== "companion_state") throw new Error(`off the contract: ${JSON.stringify(change)}`);
  return s;
}

const FOLLOWING = recorded("following-locked");
const MANUAL = variant(FOLLOWING, { link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] });
const now = MANUAL.now as Record<string, unknown>;
const STATES: Readonly<Record<string, State>> = {
  manual: MANUAL,
  following: FOLLOWING,
  paused: variant(MANUAL, { status: "paused", allowed: ["resume", "skip", "nudge"] }),
  "not-started": recorded("not-started"),
  resynced: recorded("resync-announced"),
  "long-cue": variant(MANUAL, { now: { ...now, cue: "Stay seated, push through the climb and keep the cadence. ".repeat(3).slice(0, 120).trimEnd() } }),
};

const SHOTS = join(WEB_DIR, "screenshots", "companion-large-text");
const ONLY = process.env.SPEC_ONLY ? new RegExp(process.env.SPEC_ONLY) : null;

let browser: Browser;
let probe: Page;
before(async () => {
  browser = await launchOffline();
  probe = await newPage(browser, { width: 100, height: 100 });
  mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  await browser.close();
});

/** The boxes that reach more than 1 px over or under the part of the view they are in: the same for every part. */
const spilled = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll(".run > :is(.top, .gel, .clock, .coming)")].flatMap((part) => {
      const { top, bottom } = part.getBoundingClientRect();
      return [...part.querySelectorAll(":scope > *, :scope > * > *")].flatMap((e) => {
        const [r, s] = [e.getBoundingClientRect(), getComputedStyle(e)];
        // A name's room for its letters is taken back by a negative margin.
        const [up, down] = [s.marginTop, s.marginBottom].map((m) => Math.min(0, parseFloat(m) || 0));
        const by = Math.max(top - (r.top - up), r.bottom + down - bottom);
        return s.display !== "inline" && r.height > 0 && by > 1 ? [`${e.className || e.tagName} is ${by.toFixed(1)} px out of ${part.className}`] : [];
      });
    }),
  );

describe("the companion's class view at large text", () => {
  for (const [name, state] of Object.entries(STATES)) {
    for (const [width, height] of SIZES) {
      const id = `${name}-${width}x${height}`;
      if (ONLY && !ONLY.test(id)) continue;
      it(id, async () => {
        const f = await openCompanion(browser, { width, height, mobile: true, clock: true, stored: TOKEN });
        for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
        await f.page.clock.runFor(100);
        f.live.send(state);
        await f.page.waitForSelector(".run .count");
        await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
        const ordinary = await measureLargeText(f.page);
        const problems: string[] = [];
        for (const percent of TEXT) {
          await largeText(f.page, percent);
          const at = await measureLargeText(f.page);
          const checked = await checkCompanion(f.page, probe, width, height);
          writeFileSync(join(SHOTS, `${id}-${percent}.png`), checked.png);
          problems.push(...problemsOf(ordinary, at, checked.rows, percent).map((p) => `${percent} %: ${p}`));
          problems.push(...(await spilled(f.page)).map((p) => `${percent} %: ${p}`));
        }
        assert.deepEqual(problems, []);
        // Back at the ordinary size, the view is as it was.
        await largeText(f.page, 100);
        assert.deepEqual((await measureLargeText(f.page)).texts, ordinary.texts, "back at 100 %");
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });
    }
  }

  it("fits again when its words change at large text, and not at each second of the clock", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844, mobile: true, clock: true, stored: TOKEN });
    for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
    await f.page.clock.runFor(100);
    f.live.send(MANUAL);
    await f.page.waitForSelector(".run .count");
    await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
    await largeText(f.page, 200);
    await f.page.evaluate(() => {
      const w = globalThis as unknown as { __writes: number };
      w.__writes = 0;
      new MutationObserver((records) => void (w.__writes += records.length)).observe(document.querySelector(".run")!, { attributes: true, attributeFilter: ["style", "class"] });
    });
    const writes = (): Promise<number> => f.page.evaluate(() => (globalThis as unknown as { __writes: number }).__writes);
    const clock = await f.page.locator(".count").textContent();
    await f.page.clock.runFor(2000);
    assert.notEqual(await f.page.locator(".count").textContent(), clock, "nothing was drawn again: the case shows nothing");
    assert.equal(await writes(), 0, "fitted again for the clock alone");
    f.live.send(variant(MANUAL, { seq: (MANUAL.seq as number) + 1, now: { ...now, cue: "Stay seated, push through the climb and keep the cadence. ".repeat(3).slice(0, 120).trimEnd() } }));
    await f.page.waitForSelector("text=Stay seated");
    assert.ok((await writes()) > 0, "not fitted again for a longer cue");
    const at = await measureLargeText(f.page);
    assert.deepEqual(at.cue, []);
    assert.deepEqual(at.keys, []);
    await f.context.close();
  });
});
