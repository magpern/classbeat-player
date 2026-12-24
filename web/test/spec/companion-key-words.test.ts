// Every word a key of the companion page can have fits inside it (issue #1311; companion.md, "The
// words of a key"): its own, "Sending…", "Keep holding", "Trying…" and the hint of a short tap, at
// the four checked sizes, at the ordinary text size and at the largest (200 %). Inside means within
// the key's border and padding, no word broken and no text under its K1 floor; and no key changes
// its size or its place when a word changes. Writes a PNG of each step to
// screenshots/companion-key-words/. On the fake live process, with a paused clock.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { WEB_DIR } from "../lib/browser.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake, OpenOptions } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";
import { observed } from "../lib/text-size.ts";
import { FLOORS } from "./page/companion-checks.js";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360]] as const;
/** The ordinary text size and the largest one (site.md, S9). */
const TEXT = [100, 200] as const;
const TOKEN = `cbp_ctl_${SECRET43}`;
type State = Record<string, unknown>;
const recorded = (name: string): State => examples("companion-state", "valid").find((e) => e.name.endsWith(`/${name}.json`))?.value as State;
const MANUAL: State = { ...recorded("following-locked"), link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] };
const SHOTS = join(WEB_DIR, "screenshots", "companion-key-words");

interface Box {
  readonly key: string;
  readonly box: string;
  readonly words: readonly string[];
  readonly problems: readonly string[];
}

/** Every key on the page: where it is, what it reads and what is wrong with how it reads. */
const keys = (page: Page): Promise<Box[]> =>
  page.evaluate((floors) => {
    const canvas = document.createElement("canvas").getContext("2d")!;
    // Places are taken from the page itself: at the largest text it can be scrolled by a focus.
    const origin = document.querySelector("main")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".key")].map((key) => {
      const r = key.getBoundingClientRect();
      const s = getComputedStyle(key);
      const left = r.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft);
      const right = r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight);
      const problems: string[] = [];
      const words = [...key.querySelectorAll<HTMLElement>(".kl, .kh")].map((word) => {
        const text = word.textContent ?? "";
        const range = document.createRange();
        range.selectNodeContents(word);
        const lines = [...range.getClientRects()];
        for (const line of lines) {
          if (line.left < left - 0.5 || line.right > right + 0.5) problems.push(`"${text}" is ${(line.right - line.left).toFixed(1)} px in ${(right - left).toFixed(1)}`);
        }
        const box = word.getBoundingClientRect();
        if (box.top < r.top - 0.5 || box.bottom > r.bottom + 0.5) problems.push(`"${text}" is cut at the top or the foot`);
        if (lines.length > text.split(" ").length) problems.push(`"${text}" is broken inside a word`);
        const style = getComputedStyle(word);
        canvas.font = `${style.fontWeight} 100px ${style.fontFamily}`;
        const cap = (canvas.measureText("H").actualBoundingBoxAscent / 100) * parseFloat(style.fontSize);
        const [portrait, landscape, px] = floors[word.classList.contains("kl") ? "minor" : "label"];
        const view = document.documentElement;
        const floor = Math.max((view.clientWidth > view.clientHeight ? landscape : portrait) * view.clientHeight, px);
        if (cap < floor) problems.push(`"${text}" has a cap of ${cap.toFixed(1)} px, under ${floor.toFixed(1)}`);
        return text.replace(/\u00a0/g, " ");
      });
      return { key: `${key.dataset.action}${key.dataset.delta ?? ""}`, box: [r.x - origin.x, r.y - origin.y, r.width, r.height].map((v) => v.toFixed(1)).join(" "), words, problems };
    });
  }, FLOORS as unknown as Record<"minor" | "label", [number, number, number]>);

let browser: Browser;
before(async () => {
  browser = await launchOffline();
  mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  await browser.close();
});

interface View {
  readonly f: Fake;
  /** Reads every key, holds it to the rules and keeps a picture; `same`: no key has moved since. */
  step(name: string, word: string, same?: boolean): Promise<void>;
}

async function view(width: number, height: number, percent: number, open: Partial<OpenOptions>, ready: (f: Fake) => Promise<unknown>): Promise<View> {
  const f = await openCompanion(browser, { width, height, mobile: true, clock: true, ...open });
  await ready(f);
  await f.page.evaluate(async (p) => {
    await Promise.all([...document.fonts].map((face) => face.load()));
    document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`);
  }, percent);
  await observed(f.page);
  let before: Box[] = [];
  return {
    f,
    async step(name, word, same = true) {
      await f.page.evaluate(() => document.fonts.ready);
      const now = await keys(f.page);
      await f.page.screenshot({ path: join(SHOTS, `${name}-${width}x${height}-${percent}.png`) });
      assert.ok(now.some((k) => k.words.includes(word)), `${name}: no key reads "${word}": ${JSON.stringify(now.map((k) => k.words))}`);
      assert.deepEqual(now.flatMap((k) => k.problems), [], name);
      if (same && before.length) assert.deepEqual(now.map((k) => `${k.key}: ${k.box}`), before.map((k) => `${k.key}: ${k.box}`), `${name}: a key changed its size or place`);
      before = now;
    },
  };
}

/** A class view in `state`, ready for its keys. */
const running = (width: number, height: number, percent: number, state: State): Promise<View> =>
  view(width, height, percent, { stored: TOKEN }, async (f) => {
    for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
    await f.page.clock.runFor(100);
    f.live.send(state);
    await f.page.waitForSelector(".run .count, .run .gel");
  });

/** The keys are worked by their events: at the largest text a key may be off the screen. */
const click = (v: View, key: string): Promise<void> => v.f.page.evaluate((s) => document.querySelector<HTMLElement>(s)!.click(), key);
const press = (v: View, key: string, type: "keydown" | "keyup"): Promise<void> =>
  v.f.page.evaluate(([s, t]) => void document.querySelector(s)!.dispatchEvent(new KeyboardEvent(t, { key: "Enter", bubbles: true })), [key, type] as const);

/** A held key: its own word, "Keep holding", the hint of a short tap, and "Sending…". */
async function held(v: View, state: State, action: "start" | "resume" | "skip", own: string): Promise<void> {
  const key = `[data-action=${action}]`;
  await v.step(`${action}-own`, own);
  await press(v, key, "keydown");
  await v.f.page.clock.runFor(100);
  await v.step(`${action}-holding`, "Keep holding");
  await press(v, key, "keyup");
  await v.step(`${action}-short-tap`, `Hold to ${action}`);
  // The computer sends on: without a state for 3 s the keys would give way.
  await v.f.page.clock.runFor(1500);
  v.f.live.send({ ...state, seq: (state.seq as number) + 1 });
  await v.f.page.clock.runFor(1000);
  await v.step(`${action}-after`, "Hold");
  await press(v, key, "keydown");
  await v.f.page.clock.runFor(900);
  await v.step(`${action}-sending`, "Sending…");
}

for (const [width, height] of SIZES) {
  for (const percent of TEXT) {
    describe(`the companion's key words at ${width} x ${height}, text at ${percent} %`, () => {
      const done = async (v: View): Promise<void> => {
        assert.deepEqual(v.f.errors, []);
        await v.f.context.close();
      };

      for (const [name, key, own] of [["pause", "[data-action=pause]", "Pause"], ["back", '[data-delta="-5000"]', "Back 5 s"], ["forward", '[data-delta="5000"]', "Forward 5 s"]] as const) {
        it(`${own}, then Sending…`, async () => {
          const v = await running(width, height, percent, MANUAL);
          await v.step(`${name}-own`, own);
          await click(v, key);
          await v.step(`${name}-sending`, "Sending…");
          await done(v);
        });
      }

      it("Next interval held", async () => {
        const v = await running(width, height, percent, MANUAL);
        await held(v, MANUAL, "skip", "Next interval");
        await done(v);
      });

      it("Resume held", async () => {
        const v = await running(width, height, percent, recorded("manual-paused-last-interval"));
        await held(v, recorded("manual-paused-last-interval"), "resume", "Resume");
        await done(v);
      });

      it("Start held", async () => {
        const v = await running(width, height, percent, recorded("not-started"));
        await held(v, recorded("not-started"), "start", "Start");
        await done(v);
      });

      it("Undo in the notice, then Sending…", async () => {
        const v = await running(width, height, percent, recorded("resync-announced"));
        await v.step("undo-own", "Undo");
        await click(v, "[data-action=undo_resync]");
        await v.step("undo-sending", "Sending…");
        await done(v);
      });

      for (const [name, signedIn, own, route] of [["steer", true, "Steer this class", "controller"], ["get-control", false, "Get control", "control"]] as const) {
        it(`${own}, then Sending…`, async () => {
          const v = await view(width, height, percent, { signedIn, hash: "#BCDF-GHJK" }, (f) => f.page.waitForSelector(`text=${own}`));
          // No answer comes: the key stays as it is while it sends.
          await v.f.page.route(`**/api/live/${route}`, () => undefined);
          if (!signedIn) await v.f.page.fill("#control-code", "LMNPQRST");
          await v.step(`${name}-own`, own);
          await click(v, "[data-action=control]");
          await v.step(`${name}-sending`, "Sending…");
          await done(v);
        });
      }

      it("Try again now, then Trying…", async () => {
        const v = await running(width, height, percent, MANUAL);
        v.f.live.refuse = true;
        await v.f.live.close(1006);
        await v.f.page.waitForSelector("text=Reconnecting");
        await v.f.page.clock.runFor(10_500);
        await v.f.page.waitForSelector("[data-action=reconnect]");
        await v.step("reconnect-own", "Try again now", false);
        await click(v, "[data-action=reconnect]");
        await v.step("reconnect-trying", "Trying…");
        await done(v);
      });
    });
  }
}

describe("the companion's keys while the class runs", () => {
  it("are not written again each second, a sending one included", async () => {
    const v = await running(390, 844, 100, MANUAL);
    await click(v, "[data-action=pause]");
    await v.f.page.evaluate(() => {
      const w = globalThis as unknown as { __writes: number };
      w.__writes = 0;
      new MutationObserver((records) => void (w.__writes += records.length)).observe(document.querySelector(".keys")!, { childList: true, characterData: true, subtree: true });
    });
    const clock = await v.f.page.locator(".count").textContent();
    await v.f.page.clock.runFor(2000);
    assert.notEqual(await v.f.page.locator(".count").textContent(), clock, "nothing was drawn again: the case shows nothing");
    assert.equal(await v.f.page.evaluate(() => (globalThis as unknown as { __writes: number }).__writes), 0);
    await v.f.context.close();
  });
});
