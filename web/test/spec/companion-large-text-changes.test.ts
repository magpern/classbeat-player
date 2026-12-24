// The companion's class view while the class changes under it, at the ordinary and at larger text
// sizes (issues #1340 and #1352): the words above the keys never move a key, so a press is not
// lost, the cue stays whole, a dropped row has no room, and a change of text size or window ends as
// a page opened in it would. The widest cues are in companion-keys-stay.test.ts. On the fake live
// process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { MANUAL, NOTICE, cue, openAt, places, send, sent, top, wrong } from "../lib/companion-changes.ts";
import type { State } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { largeText, measureLargeText } from "../lib/companion-large-text.ts";
import { observed } from "../lib/text-size.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360]] as const;
const zone = (MANUAL.next as Record<string, unknown>[])[0].zone;
const LONG = "Stay seated, push through the climb and keep the cadence. ".repeat(3).slice(0, 120).trimEnd();
const rows = (s: State, lengths: readonly number[]): State => ({ ...s, next: lengths.map((lengthMs, k) => ({ startMs: 800000 + 90000 * k, lengthMs, zone, cue: "Recover" })) });
const LADDER = rows(cue(MANUAL, LONG), [60000, 50000, 40000]);

/** The changes of a class, each from the one before it. */
const CHANGES: readonly (readonly [string, State])[] = [
  ["a ladder", LADDER],
  ["the next rows' lengths alone", rows(cue(MANUAL, LONG), [50000, 40000, 30000])],
  ["a shorter cue", rows(cue(MANUAL, "Go"), [50000, 40000, 30000])],
  ["a longer cue", rows(cue(MANUAL, LONG), [50000, 40000, 30000])],
  ["holding for the next song", { ...rows(cue(MANUAL, LONG), [50000, 40000, 30000]), status: "holding", allowed: ["pause", "skip", "nudge"] }],
  ["running again", cue(MANUAL, "Stay seated, push through the climb")],
];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the companion's class view while the class changes", () => {
  for (const [width, height] of SIZES) {
    for (const percent of [100, 130, 150, 200]) {
      it(`${width} x ${height}, ${percent} %: no change of the words moves a key or cuts the cue`, async () => {
        const f = await openAt(browser, width, height, percent, MANUAL);
        const keys = await places(f);
        const problems: string[] = [];
        for (const [what, state] of CHANGES) {
          await send(f, state);
          problems.push(...(await wrong(f)).map((p) => `${what}: ${p}`));
          const at = await places(f);
          if (JSON.stringify(at) !== JSON.stringify(keys)) problems.push(`${what}: the keys moved: ${at.join("; ")} from ${keys.join("; ")}`);
        }
        assert.deepEqual(problems, []);
        assert.deepEqual(f.errors, []);
        await f.context.close();
      });

      for (const [name, from, to] of [["the class view", MANUAL, cue(MANUAL, LONG)], ["with the resync notice", NOTICE, cue(NOTICE, LONG)]] as const) {
        it(`${width} x ${height}, ${percent} %, ${name}: a press on Pause counts when a longer cue comes before the release`, async () => {
          const f = await openAt(browser, width, height, percent, from);
          const p = await top(f, "[data-action=pause]");
          await f.page.mouse.move(p.x, p.y);
          await f.page.mouse.down();
          const keys = await places(f);
          await send(f, to);
          assert.deepEqual(await places(f), keys, "a key moved under the finger");
          await f.page.mouse.up();
          await f.page.clock.runFor(100);
          assert.equal(sent(f, "pause"), 1, "the press was lost");
          assert.deepEqual((await measureLargeText(f.page)).cue, []);
          await f.context.close();
        });
      }
    }

    it(`${width} x ${height}, 200 %: a held key stays put while the words change, and fires`, async () => {
      const f = await openAt(browser, width, height, 200, MANUAL);
      const p = await top(f, "[data-action=skip]");
      await f.page.mouse.move(p.x, p.y);
      await f.page.mouse.down();
      await f.page.clock.runFor(300);
      const keys = await places(f);
      await send(f, cue(MANUAL, LONG));
      assert.deepEqual(await places(f), keys);
      await f.page.clock.runFor(700);
      assert.equal(sent(f, "skip"), 1);
      await f.page.mouse.up();
      await f.context.close();
    });
  }

  it("a group gets back the room that a later group's step left free", async () => {
    const f = await openAt(browser, 390, 844, 100, MANUAL);
    const ordinary = await measureLargeText(f.page);
    await largeText(f.page, 200);
    const at = await measureLargeText(f.page);
    // Held in turn until the last group's step, these would stand at their ordinary size.
    const low = ["zone number", "next name", "interval label", "music link", "time to the song"].filter((n) => at.texts[n].size < ordinary.texts[n].size * 1.45);
    assert.deepEqual(low, []);
    await f.context.close();
  });

  it("a changed text size and a turned window end as a page opened in them would", async () => {
    const state = cue(MANUAL, LONG);
    const shown = async (f: Fake): Promise<unknown> => {
      await observed(f.page);
      const at = await measureLargeText(f.page);
      return { sizes: Object.entries(at.texts).map(([n, t]) => `${n} ${t.size}`), keys: await places(f) };
    };
    const changed = await openAt(browser, 390, 844, 200, state);
    await largeText(changed.page, 130);
    await changed.page.setViewportSize({ width: 640, height: 360 });
    await changed.page.clock.runFor(100);
    const fresh = await openAt(browser, 640, 360, 130, state);
    assert.deepEqual(await shown(changed), await shown(fresh));
    assert.deepEqual(await wrong(changed), []);
    await changed.context.close();
    await fresh.context.close();
  });
});
