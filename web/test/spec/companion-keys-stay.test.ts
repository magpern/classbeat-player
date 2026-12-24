// The companion's keys stay in place when a very wide cue arrives (issue #1352; companion.md,
// "Fitting text"): at every supported size of the check and at each text size, under a notice and
// without one, with a press under way and without. The cue is whole, and what gives way for it is
// what the spec names, in its order. On the fake live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { MANUAL, NOTICE, cue, openAt, places, send, sent, top } from "../lib/companion-changes.ts";
import type { State } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { measureLargeText } from "../lib/companion-large-text.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360], [375, 667], [430, 932], [932, 430]] as const;
const PERCENT = [100, 130, 150, 200] as const;
const wide = (n: number): string => "Mmmmmm Wwwwwww ".repeat(8).slice(0, n).trimEnd();
/** The widest letters: as long as a cue may be, and as long as one in the larger type may be. */
const CUES: readonly (readonly [string, string])[] = [["120 characters", wide(120)], ["60 characters", wide(60)]];
/**
 * What the last fitting step leaves cut, in CSS px: 60 characters under the resync notice need more
 * than the upright phones that are both wide and high have. Open for the Designer (issue #1352).
 */
const LEFT: Readonly<Record<string, number>> = { "390x844 60 characters": 8, "430x932 60 characters": 5 };

const STOPPED: State = { ...NOTICE, link: { mode: "manual", state: "manual", canUndo: true, announcement: { kind: "following_stopped", seconds: null } }, allowed: ["pause", "skip", "nudge", "undo_resync"] };
const long = (words: string, n: number): string => words.repeat(n).slice(0, n).trimEnd().padEnd(n, "x");
const name = long("Sustained threshold climb with standing surges ", 80);
/** The longest of every other word above the keys, with a plate and an estimated time to the song. */
const longest = (s: State): State => ({
  ...cue(s, wide(120)),
  now: { ...(s.now as object), zone: { number: 4, name }, cue: wide(120) },
  next: [2, 5, 7].map((number, k) => ({ startMs: 800000 + 60000 * k, lengthMs: 60000, zone: { number, name }, cue: "" })),
  nextSong: { atMs: 830000, title: long("An Extremely Long Song Title ", 200), artist: long("The Featured Artist and Orchestra ", 200) },
  ...((s.link as State).mode === "following" ? { link: { ...(s.link as object), state: "off_the_list" } } : {}),
});

/** By how many px the cue is cut, over what the last step is known to leave. */
async function cut(f: Fake, size: string, which: string, notice: boolean): Promise<string[]> {
  const over = await f.page.evaluate(() => {
    const c = document.querySelector(".cue")!;
    return [c.scrollHeight - c.clientHeight, c.scrollWidth - c.clientWidth];
  });
  const left = notice ? (LEFT[`${size} ${which}`] ?? 0) : 0;
  return over[0] > left + 1 || over[1] > 1 ? [`the cue of ${which} is cut by ${over[0]} px (${over[1]} sideways)`] : [];
}

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the companion's keys stay in place when a very wide cue arrives", () => {
  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    for (const percent of PERCENT) {
      for (const [where, state, notice] of [["under the resync notice", NOTICE, true], ["without a notice", MANUAL, false]] as const) {
        it(`${size}, ${percent} %, ${where}: no key moves, a press on Pause counts, the cue is whole`, async () => {
          const f = await openAt(browser, width, height, percent, cue(state, "Go"));
          const keys = await places(f);
          const problems: string[] = [];
          const held = async (when: string): Promise<void> => {
            const now = await places(f);
            if (JSON.stringify(now) !== JSON.stringify(keys)) problems.push(`${when}: the keys moved: ${now.join("; ")} from ${keys.join("; ")}`);
          };
          for (const [which, words] of CUES) {
            await send(f, cue(state, words));
            await held(which);
            problems.push(...(await cut(f, size, which, notice)));
            await send(f, cue(state, "Go"));
          }
          await send(f, longest(state));
          await held("the longest other words");
          for (const [k, [which, words]] of CUES.entries()) {
            await send(f, cue(state, "Go"));
            const p = await top(f, "[data-action=pause]");
            await f.page.mouse.move(p.x, p.y);
            await f.page.mouse.down();
            await send(f, cue(state, words));
            await held(`${which}, during a press`);
            problems.push(...(await cut(f, size, which, notice)).map((c) => `during a press: ${c}`));
            await f.page.mouse.up();
            await f.page.clock.runFor(100);
            if (sent(f, "pause") !== k + 1) problems.push(`${which}: the press was lost`);
            await held(`${which}, after the press`);
            // The next one is a new press: the answer to this one has come.
            const id = (JSON.parse(f.live.sent.at(-1)!) as { id: string }).id;
            f.live.send({ v: 1, type: "ack", id, result: "applied", reason: null });
            await f.page.waitForSelector("[data-action=pause]:not([aria-busy])");
          }
          assert.deepEqual(problems, []);
          assert.deepEqual(f.errors, []);
          await f.context.close();
        });
      }
    }
  }
});

describe("what gives way for a wide cue", () => {
  /** What is on the screen of the parts that can give way, and of those that never do. */
  const shown = (f: Fake): Promise<{ rows: number; artist: boolean; missing: string[]; notice: string | null }> =>
    f.page.evaluate(() => {
      const on = (e: Element | null): boolean => !!e && e.getClientRects().length > 0;
      return {
        rows: [...document.querySelectorAll(".coming > .next")].filter(on).length,
        artist: on(document.querySelector(".song .sa")),
        missing: [".gel-num", ".gel-name", ".count", ".song .lbl", ".song .when", ".song .st"].filter((q) => !on(document.querySelector(q))),
        notice: document.querySelector(".notice")?.textContent ?? null,
      };
    });
  /** Whether the cue would fit without the last of the steps that were taken. */
  const early = (f: Fake): Promise<boolean> =>
    f.page.evaluate(() => {
      const run = document.querySelector(".run")!;
      const c = document.querySelector(".cue")!;
      const row = document.querySelector(".coming > .next.cut");
      const [on, name] = run.classList.contains("tighter") ? [[run], "tighter"] : run.classList.contains("tight") ? [[run], "tight"] : [row ? [row, row.previousElementSibling!] : [], "cut"];
      if (!on.length) return false;
      for (const e of on) e.classList.remove(name);
      const fits = c.scrollHeight <= c.clientHeight + 1;
      for (const e of on) e.classList.add(name);
      return fits;
    });
  const next = (s: State): State => ({ ...s, next: [2, 5, 3].map((number, k) => ({ startMs: 800000 + 60000 * k, lengthMs: 60000, zone: { number, name: "Tempo" }, cue: "" })) });

  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    it(`${size}: the further next rows, then the artist, then the last next row, and never another part`, async () => {
      const f = await openAt(browser, width, height, 100, next(cue(NOTICE, "Go")));
      const upright = height > width;
      const seen = new Set<string>();
      const problems: string[] = [];
      for (const word of ["Mmmmmm ", "WWWWWWWWWWW "]) {
        for (let n = 5; n <= 120; n += 5) {
          await send(f, next(cue(NOTICE, word.repeat(20).slice(0, n).trimEnd())));
          const at = await shown(f);
          const step = `${at.rows} ${at.artist ? "artist" : "-"}`;
          seen.add(step);
          if (at.missing.length) problems.push(`${word}${n}: ${at.missing.join(", ")} gone`);
          if (at.notice !== "Resynced, 30 s backUndo") problems.push(`${word}${n}: the notice says "${at.notice}"`);
          if (await early(f)) problems.push(`${word}${n}: the last step was taken though the cue fits without it (${step})`);
        }
      }
      assert.deepEqual(problems, []);
      // On its side the view shows no artist.
      const steps = upright ? ["3 artist", "2 artist", "1 artist", "1 -", "0 -"] : ["3 -", "2 -", "1 -", "0 -"];
      assert.deepEqual([...seen].filter((step) => !steps.includes(step)), []);
      // The cue grows by a line at a time: at some sizes no cue stops at the artist.
      const passed = size === "360x640" ? [] : ["1 -"];
      assert.deepEqual(steps.filter((step) => !seen.has(step) && !(upright && passed.includes(step))), [], "a step that no cue reached");
      // A shorter cue brings everything back.
      await send(f, next(cue(NOTICE, "Go")));
      assert.deepEqual({ ...(await shown(f)), notice: "" }, { rows: 3, artist: upright, missing: [], notice: "" });
      await f.context.close();
    });
  }

  for (const [what, state, text] of [["resync", NOTICE, "Resynced, 30 s backUndo"], ["Following stopped", STOPPED, "Following stopped: manual clockUndo"]] as const) {
    it(`the ${what} notice is its heading and Undo`, async () => {
      const f = await openAt(browser, 390, 844, 100, cue(state, "Go"));
      assert.equal((await shown(f)).notice, text);
      const at = await measureLargeText(f.page);
      assert.deepEqual([...at.keys, ...at.cue], []);
      await f.context.close();
    });
  }
});
