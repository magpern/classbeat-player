// The companion's keys stay in place when a very wide cue arrives (issue #1352; companion.md,
// "Fitting text"): at every supported size of the check and at each text size, under a notice and
// without one, with a press under way and without. The cue is whole, and what gives way for it is
// what the spec names, in its order. On the fake live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { FOLLOWING, MANUAL, NOTICE, cue, openAt, places, send, sent, top, wrong } from "../lib/companion-changes.ts";
import type { State } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { measureLargeText } from "../lib/companion-large-text.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360], [375, 667], [430, 932], [932, 430]] as const;
const PERCENT = [100, 130, 150, 200] as const;
const wide = (n: number): string => "Mmmmmm Wwwwwww ".repeat(8).slice(0, n).trimEnd();
const LONG = "Overgeared, deliberately unhurried climbing: strengthening hamstrings, uncompromising breathing, unshakeable concentration".slice(0, 120);
/** The widest letters: as long as a cue may be, and as long as one in the larger type may be. */
const WIDEST: readonly (readonly [string, string])[] = [["120 characters", wide(120)], ["60 characters", wide(60)]];
/** What is held whole (companion.md, "Fitting text"): those, and the longest cues of ordinary long words. */
const CUES: readonly (readonly [string, string])[] = [
  ...WIDEST,
  ["ordinary long words", LONG],
  ["the same in capitals", LONG.toUpperCase()],
  ["ordinary words in capitals", "STAND UP NOW: HEAVY GEARS, PUSH THROUGH THE ENTIRE CHORUS, NO SITTING DOWN UNTIL THE DROP. BREATHE, HOLD IT, KEEP SMOOTH"],
];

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

/** By how many px the cue is cut. */
async function cut(f: Fake, which: string): Promise<string[]> {
  const over = await f.page.evaluate(() => {
    const c = document.querySelector(".cue")!;
    return [c.scrollHeight - c.clientHeight, c.scrollWidth - c.clientWidth];
  });
  return over[0] > 1 || over[1] > 1 ? [`the cue of ${which} is cut by ${over[0]} px (${over[1]} sideways)`] : [];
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
      for (const [where, state] of [["under the resync notice", NOTICE], ["without a notice", MANUAL]] as const) {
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
            problems.push(...(await cut(f, which)));
            // No dropped row has room, and the page does not scroll.
            problems.push(...(await wrong(f)).map((w) => `${which}: ${w}`));
            await send(f, cue(state, "Go"));
          }
          await send(f, longest(state));
          await held("the longest other words");
          for (const [k, [which, words]] of WIDEST.entries()) {
            await send(f, cue(state, "Go"));
            const p = await top(f, "[data-action=pause]");
            await f.page.mouse.move(p.x, p.y);
            await f.page.mouse.down();
            await send(f, cue(state, words));
            await held(`${which}, during a press`);
            problems.push(...(await cut(f, which)).map((c) => `during a press: ${c}`));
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

      for (const [where, state] of [["under the resync notice", NOTICE], ["without a notice", FOLLOWING]] as const) {
        it(`${size}, ${percent} %, ${where}, not a class song and every other word at its longest: the cue is whole and no key moves`, async () => {
          const f = await openAt(browser, width, height, percent, cue(longest(state), "Go"));
          assert.equal(await f.page.locator(".top .link.alert").count() + (await f.page.locator(".count.est").count()), 2, "no plate or no estimate: the case shows nothing");
          const keys = await places(f);
          const problems: string[] = [];
          for (const [which, words] of CUES) {
            await send(f, cue(longest(state), words));
            if (JSON.stringify(await places(f)) !== JSON.stringify(keys)) problems.push(`${which}: the keys moved`);
            problems.push(...(await cut(f, which)));
            problems.push(...(await wrong(f)).map((w) => `${which}: ${w}`));
          }
          assert.deepEqual(problems, []);
          await f.context.close();
        });
      }
    }
  }
});

describe("what gives way for a wide cue", () => {
  /** What is on the screen of the parts that can give way, and of those that never do. */
  const shown = (f: Fake): Promise<{ rows: number; artist: boolean; size: number; missing: string[]; notice: string | null }> =>
    f.page.evaluate(() => {
      const on = (e: Element | null): boolean => !!e && e.getClientRects().length > 0;
      return {
        rows: [...document.querySelectorAll(".coming > .next")].filter(on).length,
        artist: on(document.querySelector(".song .sa")),
        size: parseFloat(getComputedStyle(document.querySelector(".cue")!).fontSize),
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
      const [on, name] = run.classList.contains("tighter") ? [[run], "tighter"] : run.classList.contains("small") ? [[run], "small"] : run.classList.contains("tight") ? [[run], "tight"] : [row ? [row, row.previousElementSibling!] : [], "cut"];
      if (!on.length) return false;
      for (const e of on) e.classList.remove(name);
      const fits = c.scrollHeight <= c.clientHeight + 1;
      for (const e of on) e.classList.add(name);
      return fits;
    });
  const next = (s: State): State => ({ ...s, next: [2, 5, 3].map((number, k) => ({ startMs: 800000 + 60000 * k, lengthMs: 60000, zone: { number, name: "Tempo" }, cue: "" })) });

  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    it(`${size}: the further next rows, the artist, the smaller type, the last next row, and never another part`, async () => {
      const f = await openAt(browser, width, height, 100, next(cue(NOTICE, "Go")));
      const upright = height > width;
      const full = (await shown(f)).size;
      const seen = new Set<string>();
      const problems: string[] = [];
      for (const word of ["Mmmmmm ", "WWWWWWWWWWW "]) {
        for (let n = 5; n <= 120; n += 5) {
          await send(f, next(cue(NOTICE, word.repeat(20).slice(0, n).trimEnd())));
          const at = await shown(f);
          // A cue over 60 characters is in the smaller type from the start.
          const small = n <= 60 && at.size < full - 0.5;
          const step = `${at.rows} ${at.artist ? "artist" : "-"}${small ? " small" : n > 60 ? " long" : ""}`;
          seen.add(step);
          if (at.missing.length) problems.push(`${word}${n}: ${at.missing.join(", ")} gone`);
          if (at.notice !== "Resynced, 30 s backUndo") problems.push(`${word}${n}: the notice says "${at.notice}"`);
          if (await early(f)) problems.push(`${word}${n}: the last step was taken though the cue fits without it (${step})`);
        }
      }
      assert.deepEqual(problems, []);
      // On its side the view shows no artist.
      const rows = upright ? ["3 artist", "2 artist", "1 artist", "1 -"] : ["3 -", "2 -", "1 -"];
      const steps = [...rows, "1 - small", "0 - small", ...rows.map((r) => `${r} long`), "0 - long"];
      assert.deepEqual([...seen].filter((step) => !steps.includes(step)), []);
      // The larger type runs out of room only on the upright phones that are both wide and high.
      const reached = [rows[0], ...(size === "390x844" || size === "430x932" ? ["1 - small"] : []), "0 - long"];
      assert.deepEqual(reached.filter((step) => !seen.has(step)), [], `a step that no cue reached: ${[...seen].join(", ")}`);
      // A shorter cue brings everything back.
      await send(f, next(cue(NOTICE, "Go")));
      assert.deepEqual({ ...(await shown(f)), notice: "" }, { rows: 3, artist: upright, size: full, missing: [], notice: "" });
      await f.context.close();
    });
  }

  it("the line limit of a cue that did not fit goes with the next fit, for the same cue and a shorter one", async () => {
    // As wide as fits with the other words short, and not with them at their longest.
    const words = "WWWWWWWWWWW ".repeat(10).slice(0, 108).trimEnd();
    const f = await openAt(browser, 360, 640, 100, cue(longest(NOTICE), "Go"));
    const limit = (): Promise<{ limited: boolean; style: string | null }> =>
      f.page.evaluate(() => {
        const c = document.querySelector<HTMLElement>(".cue")!;
        return { limited: c.classList.contains("clamped"), style: c.getAttribute("style") };
      });
    await send(f, cue(longest(NOTICE), words));
    assert.equal((await limit()).limited, true, "the cue fits: the case shows nothing");
    // The same cue, and more room: the other words are shorter.
    await send(f, cue(MANUAL, words));
    assert.deepEqual([(await limit()).limited, (await limit()).style || null, await cut(f, "the same cue")], [false, null, []]);
    await send(f, cue(longest(NOTICE), words));
    await send(f, cue(longest(NOTICE), "Go"));
    assert.deepEqual(await limit(), { limited: false, style: null });
    await f.context.close();
  });

  for (const [width, height] of SIZES) {
    it(`${width}x${height}: a cue that no step makes whole ends in an ellipsis after a whole line, and is all in the page`, async () => {
      const words = "WWWWWWWWWWW ".repeat(10).slice(0, 120).trimEnd();
      for (const percent of [100, 200]) {
        const f = await openAt(browser, width, height, percent, cue(longest(NOTICE), "Go"));
        const keys = await places(f);
        await send(f, cue(longest(NOTICE), words));
        const at = await f.page.evaluate(() => {
          const c = document.querySelector<HTMLElement>(".cue")!;
          const s = getComputedStyle(c);
          return { height: c.clientHeight, line: parseFloat(s.lineHeight), clamp: s.webkitLineClamp, over: c.scrollHeight - c.clientHeight, foot: c.getBoundingClientRect().bottom, text: c.textContent };
        });
        const lines = Math.round(at.height / at.line);
        assert.ok(at.over > 1, "the cue fits: the case shows nothing");
        assert.ok(lines >= 1 && Math.abs(at.height - lines * at.line) <= 1, `${at.height} px is no whole number of lines of ${at.line} px`);
        assert.equal(at.clamp, String(lines));
        assert.equal(at.text, words);
        assert.deepEqual(await places(f), keys, "a key moved");
        const top = Math.min(...keys.map((k) => parseFloat(k.split(" ")[2])));
        assert.ok(at.foot <= top, `the cue ends at ${at.foot}, the keys begin at ${top}`);
        // Under the last line nothing of the cue is drawn: the picture is the same without it.
        const under = { x: 0, y: Math.ceil(at.foot), width, height: Math.floor(top) - Math.ceil(at.foot) };
        if (under.height > 0) {
          const drawn = await f.page.screenshot({ clip: under });
          await f.page.evaluate(() => void (document.querySelector<HTMLElement>(".cue")!.style.visibility = "hidden"));
          assert.ok(drawn.equals(await f.page.screenshot({ clip: under })), "something of the cue shows under its last line");
        }
        // The next cue starts from the first step.
        await send(f, cue(longest(NOTICE), "Go"));
        assert.equal(await f.page.evaluate(() => getComputedStyle(document.querySelector(".cue")!).webkitLineClamp), "none");
        await f.context.close();
      }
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
