// The companion's class view at large text while the class changes under it (issue #1340): the
// words above the keys never move a key, so a press is not lost, the cue stays whole, a dropped
// row has no room, and a change of text size or window ends as a page opened in it would. On the
// fake live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { parseInbound } from "../../src/companion/core/wire.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { largeText, measureLargeText } from "../lib/companion-large-text.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";
import { observed } from "../lib/text-size.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360]] as const;
const TOKEN = `cbp_ctl_${SECRET43}`;
type State = Record<string, unknown>;
const recorded = (name: string): State => examples("companion-state", "valid").find((e) => e.name.endsWith(`/${name}.json`))?.value as State;

const FOLLOWING = recorded("following-locked");
const MANUAL: State = { ...FOLLOWING, link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] };
const now = MANUAL.now as Record<string, unknown>;
const zone = (MANUAL.next as Record<string, unknown>[])[0].zone;
const LONG = "Stay seated, push through the climb and keep the cadence. ".repeat(3).slice(0, 120).trimEnd();
const cue = (s: State, text: string): State => ({ ...s, now: { ...now, cue: text } });
const rows = (s: State, lengths: readonly number[]): State => ({ ...s, next: lengths.map((lengthMs, k) => ({ startMs: 800000 + 90000 * k, lengthMs, zone, cue: "Recover" })) });
const LADDER = rows(cue(MANUAL, LONG), [60000, 50000, 40000]);
const NOTICE: State = { ...recorded("resync-announced") };
/** As long as a cue may be, of the widest letters: it does not fit with all of the view. */
const WIDE = "Mmmmmm Wwwwwww ".repeat(8).slice(0, 120).trimEnd();
/**
 * How much of it is whole at large text, by the size of the screen, under the resync notice: on the
 * smaller screens the whole of it is not. (At 100 %, with the notice's detail line, 360 x 640 holds
 * only 87.)
 */
const WHOLE: Readonly<Record<string, number>> = { "390x844": 120, "844x390": 120, "360x640": 104, "640x360": 104 };
const noticeCue = (text: string): State => ({ ...NOTICE, now: { ...(NOTICE.now as object), cue: text } });

/** The changes of a class, each from the one before it. */
const CHANGES: readonly (readonly [string, State])[] = [
  ["a ladder", LADDER],
  ["the next rows' lengths alone", rows(cue(MANUAL, LONG), [50000, 40000, 30000])],
  ["a shorter cue", rows(cue(MANUAL, "Go"), [50000, 40000, 30000])],
  ["a longer cue", rows(cue(MANUAL, LONG), [50000, 40000, 30000])],
  ["holding for the next song", { ...rows(cue(MANUAL, LONG), [50000, 40000, 30000]), status: "holding", allowed: ["pause", "skip", "nudge"] }],
  ["running again", cue(MANUAL, "Stay seated, push through the climb")],
];

let seq = 1000;
/** Sends `state` as the newest and waits until it is drawn. */
async function send(f: Fake, state: State): Promise<void> {
  const s: State = { ...state, seq: ++seq };
  assert.equal(parseInbound(JSON.stringify(s))?.type, "companion_state", "off the contract");
  f.live.send(s);
  const text = (s.now as { cue: string }).cue;
  const length = (s.next as { lengthMs: number }[])[0]?.lengthMs / 1000;
  await f.page.waitForFunction(([t, l]) => document.querySelector(".cue")?.textContent === t && document.querySelector(".next .dim")?.textContent === l, [text, `${Math.floor(Number(length) / 60)}:${String(Number(length) % 60).padStart(2, "0")}`] as const);
}

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

async function open(width: number, height: number, percent: number, state: State): Promise<Fake> {
  const f = await openCompanion(browser, { width, height, mobile: true, clock: true, stored: TOKEN });
  for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
  await f.page.clock.runFor(100);
  f.live.send({ ...state, seq: ++seq });
  await f.page.waitForSelector(".run .count");
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  if (percent !== 100) await largeText(f.page, percent);
  return f;
}

const places = (f: Fake): Promise<string[]> =>
  f.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".key")].map((k) => {
    const r = k.getBoundingClientRect();
    return `${k.dataset.action}${k.dataset.delta ?? ""} ${r.x.toFixed(0)} ${r.y.toFixed(0)} ${r.width.toFixed(0)} ${r.height.toFixed(0)}`;
  }));
/** What the fitting can get wrong after a change. */
async function wrong(f: Fake): Promise<string[]> {
  const at = await measureLargeText(f.page);
  return [...at.keys, ...at.cue, ...at.dropped];
}
/** Where a press on `key` begins: 4 px under its top edge. */
async function top(f: Fake, key: string): Promise<{ x: number; y: number }> {
  const box = (await f.page.locator(key).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + 4 };
}
const sent = (f: Fake, action: string): number => f.live.sent.filter((t) => t.includes('"command"') && t.includes(`"${action}"`)).length;

describe("the companion's class view at large text while the class changes", () => {
  for (const [width, height] of SIZES) {
    for (const percent of [130, 150, 200]) {
      it(`${width} x ${height}, ${percent} %: no change of the words moves a key or cuts the cue`, async () => {
        const f = await open(width, height, percent, MANUAL);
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

      for (const [name, from, to] of [["the class view", MANUAL, cue(MANUAL, LONG)], ["with the resync notice", NOTICE, { ...NOTICE, now: { ...(NOTICE.now as object), cue: LONG } }]] as const) {
        it(`${width} x ${height}, ${percent} %, ${name}: a press on Pause counts when a longer cue comes before the release`, async () => {
          const f = await open(width, height, percent, from);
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

    const wide = WIDE.slice(0, WHOLE[`${width}x${height}`]).trimEnd();
    for (const percent of [130, 150, 200]) {
      it(`${width} x ${height}, ${percent} %: a wide cue under the resync notice moves no key and stays whole`, async () => {
        const f = await open(width, height, percent, noticeCue("Go"));
        const keys = await places(f);
        await send(f, noticeCue(wide));
        assert.deepEqual(await places(f), keys, "a key moved");
        assert.deepEqual(await wrong(f), []);
        await send(f, noticeCue(WIDE));
        assert.deepEqual(await places(f), keys, "a key moved for the longest cue");
        await f.context.close();
      });

      it(`${width} x ${height}, ${percent} %: a press on Pause counts when a wide cue comes under the resync notice`, async () => {
        const f = await open(width, height, percent, noticeCue("Go"));
        const keys = await places(f);
        const p = await top(f, "[data-action=pause]");
        await f.page.mouse.move(p.x, p.y);
        await f.page.mouse.down();
        await send(f, noticeCue(wide));
        assert.deepEqual(await places(f), keys, "a key moved under the finger");
        assert.deepEqual((await measureLargeText(f.page)).cue, [], "during the press");
        await f.page.mouse.up();
        await f.page.clock.runFor(100);
        assert.equal(sent(f, "pause"), 1, "the press was lost");
        assert.deepEqual(await places(f), keys, "a key moved at the release");
        assert.deepEqual((await measureLargeText(f.page)).cue, []);
        await f.context.close();
      });
    }

    it(`${width} x ${height}, 200 %: a held key stays put while the words change, and fires`, async () => {
      const f = await open(width, height, 200, MANUAL);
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
    const f = await open(390, 844, 100, MANUAL);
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
    const changed = await open(390, 844, 200, state);
    await largeText(changed.page, 130);
    await changed.page.setViewportSize({ width: 640, height: 360 });
    await changed.page.clock.runFor(100);
    const fresh = await open(640, 360, 130, state);
    assert.deepEqual(await shown(changed), await shown(fresh));
    assert.deepEqual(await wrong(changed), []);
    await changed.context.close();
    await fresh.context.close();
  });
});
