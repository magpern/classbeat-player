// A field that has the focus is on the screen after every fit of a page (issue #1363; docs/design/
// rider.md, "Large text"): a form that is refused puts the focus on what is wrong, and the page must
// not scroll it away, wherever the page was scrolled to. In the phone apps' page, which is written in
// its place, and in the browser's, which is put on the screen anew. A field the rider scrolled away
// from is never brought back, and a change of the window's height alone moves nothing: the browser
// itself shows the field when a keyboard opens. On the fakes, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { appInClass, startApp } from "../lib/rider-app-page.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { riderText } from "../lib/rider-large-text.ts";
import { press } from "../lib/rider-sensor-stages.ts";
import { CLASS_SIZES, IN, RUN, inClass } from "../lib/rider-stages.ts";
import { observed } from "../lib/text-size.ts";

const TEXT = [150, 190, 200] as const;
const FORMS = {
  Join: { field: "#rider-nickname", key: "[data-action=join]", bad: "", good: "Anna" },
  "My numbers": { field: "#rider-ftp", key: "[data-action=done]", bad: "9999", good: "250" },
} as const;
type Name = keyof typeof FORMS;
const PAGES = ["the apps' page", "the browser's page"] as const;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

async function openForm(app: boolean, name: Name, width: number, height: number, percent: number): Promise<RiderFake> {
  const f = await openRider(browser, { width, height, clock: true, mobile: true, ...IN });
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  if (app) await startApp(f);
  if (name === "My numbers") {
    await (app ? appInClass(f, RUN) : inClass(RUN)(f));
    await press("my_numbers")(f);
  }
  await f.page.waitForSelector(FORMS[name].field);
  await riderText(f.page, percent);
  return f;
}

interface Seen {
  readonly focus: string;
  readonly top: number;
  readonly bottom: number;
  /** The end of the words that say what is wrong; null with none. */
  readonly error: number | null;
  readonly screen: number;
  readonly scroll: number;
}
const look = (f: RiderFake): Promise<Seen> =>
  f.page.evaluate(() => {
    const e = document.activeElement!;
    const r = e.getBoundingClientRect();
    const line = e.parentElement!.querySelector(".err-line");
    return { focus: `#${e.id}`, top: r.top, bottom: r.bottom, error: line ? line.getBoundingClientRect().bottom : null, screen: visualViewport!.height, scroll: scrollY };
  });
/** The focused field is whole on the screen, and with it what is wrong where both have room. */
async function shows(f: RiderFake, field: string, what: string): Promise<string[]> {
  await observed(f.page);
  const s = await look(f);
  const said = `${what}: ${s.focus} is at ${s.top.toFixed(0)} to ${s.bottom.toFixed(0)} of ${s.screen}, scrolled to ${s.scroll.toFixed(0)}`;
  if (s.focus !== field) return [`${said}, and ${field} should have the focus`];
  if (s.top < -1 || s.bottom > s.screen + 1) return [said];
  if (s.error !== null && s.error - s.top <= s.screen && s.error > s.screen + 1) return [`${said}, and what is wrong ends at ${s.error.toFixed(0)}`];
  return [];
}

const PLACES = ["partly over the top", "partly under the bottom", "whole"] as const;
/** Scrolls so that the field with the focus is at `place`; false where the page cannot. */
async function put(f: RiderFake, field: string, place: (typeof PLACES)[number]): Promise<boolean> {
  await f.page.evaluate(([sel, at]) => {
    const r = document.querySelector(sel)!.getBoundingClientRect();
    const to = at === "partly over the top" ? r.top + r.height / 3 : at === "partly under the bottom" ? r.bottom - innerHeight - r.height / 3 : r.top - 4;
    scrollTo({ top: scrollY + to, behavior: "instant" });
  }, [field, place] as const);
  await observed(f.page);
  const s = await look(f);
  return place === "whole" ? s.top >= 0 && s.bottom <= s.screen : place === "partly over the top" ? s.top < -1 && s.bottom > 0 : s.bottom > s.screen + 1 && s.top < s.screen;
}
/** What the page does on Enter in the field, and nothing of what the browser does by itself for a key of a keyboard: scroll to the caret. */
const enter = (f: RiderFake, field: string): Promise<void> => f.page.evaluate((sel) => void document.querySelector(sel)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })), field);
/** The same for typing. */
const type = (f: RiderFake, field: string, text: string): Promise<void> =>
  f.page.evaluate(([sel, value]) => {
    const e = document.querySelector<HTMLInputElement>(sel)!;
    e.value = value;
    e.dispatchEvent(new Event("input", { bubbles: true }));
  }, [field, text] as const);

let staged = 0;
describe("a field of the rider's forms that has the focus", () => {
  for (const at of PAGES) {
    for (const name of Object.keys(FORMS) as Name[]) {
      const { field, key, bad, good } = FORMS[name];
      const app = at === PAGES[0];
      for (const [width, height] of CLASS_SIZES) {
        for (const percent of TEXT) {
          const id = `${name}, ${at}, ${width} x ${height}, ${percent} %`;
          it(`${id}: is on the screen when the form is refused, and when the error goes away`, async () => {
            const f = await openForm(app, name, width, height, percent);
            const wrong: string[] = [];
            for (const place of PLACES) {
              await type(f, field, bad);
              await f.page.focus(field);
              await observed(f.page);
              if (!(await put(f, field, place))) continue;
              if (place !== "whole") staged += 1;
              await enter(f, field);
              await f.page.waitForSelector(`${field}[aria-invalid=true]`);
              wrong.push(...(await shows(f, field, `refused, ${place}`)));
              if (!(await put(f, field, place))) continue;
              await type(f, field, good);
              await f.page.waitForSelector(`${field}[aria-invalid=true]`, { state: "detached" });
              wrong.push(...(await shows(f, field, `typed, ${place}`)));
            }
            assert.deepEqual(wrong, []);
            assert.deepEqual(f.errors, []);
            await f.context.close();
          });

          // The browser's page leaves the focus where the press put it: on the key.
          if (app) it(`${id}: is on the screen when the key at the page's end is pressed`, async () => {
            const f = await openForm(app, name, width, height, percent);
            await f.page.fill(field, bad);
            await f.page.evaluate(() => scrollTo(0, 1e6));
            await observed(f.page);
            const b = (await f.page.locator(key).boundingBox())!;
            await f.page.mouse.click(b.x + b.width / 2, Math.min(b.y + b.height / 2, height - 2));
            await f.page.waitForSelector(`${field}[aria-invalid=true]`);
            assert.deepEqual(await shows(f, field, "refused"), []);
            await f.context.close();
          });
        }

        it(`${name}, ${at}, ${width} x ${height}: is on the screen when the text size changes, the phone is turned, and it is refused with a keyboard open`, async () => {
          const f = await openForm(app, name, width, height, 150);
          const wrong: string[] = [];
          await type(f, field, bad);
          await f.page.focus(field);
          for (const place of PLACES) {
            // To and from the ordinary size too.
            for (const percent of [200, 130, 100, 190, 150]) {
              await put(f, field, place);
              await riderText(f.page, percent);
              wrong.push(...(await shows(f, field, `text to ${percent} %, ${place}`)));
            }
            for (const [w, h] of [[height, width], [width, height]] as const) {
              await put(f, field, place);
              await f.page.setViewportSize({ width: w, height: h });
              wrong.push(...(await shows(f, field, `turned to ${w} x ${h}, ${place}`)));
            }
            // A keyboard takes the lower part of the screen: more than half of it on its side.
            const left = Math.round(height > width ? height * 0.55 : height * 0.45);
            for (const h of [left, height]) {
              await put(f, field, place);
              await f.page.setViewportSize({ width, height: h });
              await observed(f.page);
              await put(f, field, place);
              await enter(f, field);
              await f.page.waitForSelector(`${field}[aria-invalid=true]`);
              wrong.push(...(await shows(f, field, `refused, ${h} px high, ${place}`)));
              await type(f, field, good);
              await f.page.waitForSelector(`${field}[aria-invalid=true]`, { state: "detached" });
              wrong.push(...(await shows(f, field, `typed, ${h} px high, ${place}`)));
              await type(f, field, bad);
            }
          }
          assert.deepEqual(wrong, []);
          assert.deepEqual(f.errors, []);
          await f.context.close();
        });
      }
    }
  }

  it("was put partly off the screen in the cases above", () => assert.ok(staged > 24, `only ${staged} places`));

  /** A press on the switch that leaves the focus in the field, as in Safari on an iPhone. */
  const pressOnly = (f: RiderFake, types: readonly string[]): Promise<void> =>
    f.page.evaluate((list) => {
      for (const t of list) document.querySelector("[data-action=remember]")!.dispatchEvent(new PointerEvent(t, { bubbles: true }));
    }, types);
  const topOf = (f: RiderFake, sel: string): Promise<number> => f.page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top, sel);

  it("stays in its place while it is typed in, though something else was pressed since it got the focus", async () => {
    const f = await openForm(true, "Join", 360, 640, 200);
    const { field, good } = FORMS.Join;
    await f.page.focus(field);
    await enter(f, field);
    await f.page.waitForSelector(`${field}[aria-invalid=true]`);
    await put(f, field, "whole");
    await pressOnly(f, ["pointerdown", "pointerup"]);
    const [was, high] = [await topOf(f, field), await f.page.evaluate(() => document.scrollingElement!.scrollHeight)];
    await type(f, field, good);
    await observed(f.page);
    assert.ok((await f.page.evaluate(() => document.scrollingElement!.scrollHeight)) < high - 20, "the page is not shorter: the case shows nothing");
    assert.ok(Math.abs((await topOf(f, field)) - was) <= 1, `the field went from ${was} to ${await topOf(f, field)}`);
    await f.context.close();
  });

  it("does not take a key from under the finger that is on it", async () => {
    const f = await openForm(true, "Join", 640, 360, 150);
    const KEY = "[data-action=remember]";
    await f.page.focus(FORMS.Join.field);
    await f.page.evaluate((s) => scrollBy(0, document.querySelector(s)!.getBoundingClientRect().top - 20), KEY);
    await observed(f.page);
    const s = await look(f);
    assert.ok(s.bottom < 0, "the field is on the screen: the case shows nothing");
    await pressOnly(f, ["pointerdown"]);
    const was = await topOf(f, KEY);
    await riderText(f.page, 190);
    assert.ok(Math.abs((await topOf(f, KEY)) - was) <= 1, `the key went from ${was} to ${await topOf(f, KEY)}`);
    // Left aside, it is not fetched later either.
    await pressOnly(f, ["pointerup"]);
    await riderText(f.page, 200);
    assert.ok((await look(f)).bottom < 1, `the field came back to ${(await look(f)).top}`);
    await f.context.close();
  });

  it("does not take a key from under the finger that is on it to show the rest of the field", async () => {
    const f = await openForm(true, "Join", 844, 340, 150);
    await f.page.focus(FORMS.Join.field);
    await f.page.evaluate((s) => scrollBy(0, document.querySelector(s)!.getBoundingClientRect().top + 20), FORMS.Join.field);
    await observed(f.page);
    const s = await look(f);
    assert.ok(s.top < -10 && s.bottom > 10, `the field is at ${s.top} to ${s.bottom}: the case shows nothing`);
    await pressOnly(f, ["pointerdown"]);
    const was = await topOf(f, "[data-action=remember]");
    await riderText(f.page, 160);
    const now = await topOf(f, "[data-action=remember]");
    assert.ok(Math.abs(now - was) <= 1, `the key went from ${was} to ${now}`);
    assert.ok((await look(f)).top < -10, "the field is whole on the screen: the case shows nothing");
    await f.context.close();
  });

  for (const at of PAGES) {
    it(`${at}: is whole on the screen when some of it showed before the text was made larger, or 100 % again`, async () => {
      const larger = await openForm(at === PAGES[0], "Join", 320, 640, 100);
      const { field } = FORMS.Join;
      await larger.page.focus(field);
      await larger.page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      await observed(larger.page);
      const s = await look(larger);
      assert.ok(s.top > 0 && s.top < 640, `the field is at ${s.top}: the case shows nothing`);
      await riderText(larger.page, 200);
      assert.deepEqual(await shows(larger, field, "100 to 200 %"), []);
      await larger.context.close();

      const f = await openForm(at === PAGES[0], "Join", 844, 280, 200);
      await f.page.focus(field);
      assert.ok(await put(f, field, "partly over the top"), JSON.stringify(await look(f)));
      await riderText(f.page, 100);
      assert.deepEqual(await shows(f, field, "200 to 100 %"), []);
      await f.context.close();
    });
  }

  it("is whole on the screen in larger text when it was below the screen before, and smaller text brought it there without a scroll", async () => {
    const f = await openForm(true, "Join", 320, 640, 200);
    const { field } = FORMS.Join;
    for (const less of [100, 150]) {
      await f.page.evaluate((q) => {
        document.querySelector<HTMLElement>(q)!.blur();
        scrollTo({ top: 0, behavior: "instant" });
        document.querySelector<HTMLElement>(q)!.focus({ preventScroll: true });
      }, field);
      await observed(f.page);
      assert.ok((await look(f)).top > 640 && (await look(f)).scroll === 0, `the field is at ${JSON.stringify(await look(f))}: the case shows nothing`);
      await riderText(f.page, less);
      assert.ok((await look(f)).top < 640);
      await riderText(f.page, 200);
      assert.deepEqual(await shows(f, field, `${less} and 200 % again`), []);
    }
    await f.context.close();
  });

  const scrolled = (f: RiderFake): Promise<number> => f.page.evaluate(() => scrollY);
  const room = (f: RiderFake): Promise<number> => f.page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight);
  const topOfScreen = (f: RiderFake): Promise<void> => f.page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  /** How often the field was off the screen before each change below. */
  const left: Record<string, number> = {};
  /** A real finger that drags the page up by `by`; returns what lifts it. */
  async function drag(f: RiderFake, by: number, from: { x: number; y: number }): Promise<() => Promise<void>> {
    const cdp = await f.context.newCDPSession(f.page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let k = 1; k <= 10; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y - (by * k) / 10 }] });
    await observed(f.page);
    return async () => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await observed(f.page);
    };
  }
  /** The form with its field filled in and focused, dragged by finger until the page is at its end; returns what lifts the last finger. */
  async function draggedToTheEnd(f: RiderFake, field: string, text: string, width: number, height: number): Promise<() => Promise<void>> {
    await f.page.fill(field, text);
    await topOfScreen(f);
    await observed(f.page);
    let lift = async (): Promise<void> => undefined;
    for (let k = 0; k < 12 && (await scrolled(f)) < (await room(f)) - 1; k++) {
      await lift();
      lift = await drag(f, height * 0.7, { x: width - 6, y: height * 0.85 });
    }
    assert.ok((await scrolled(f)) >= (await room(f)) - 1, `dragged to ${await scrolled(f)} of ${await room(f)}`);
    assert.equal((await look(f)).focus, field, "the drag took the focus: the case shows nothing");
    return lift;
  }

  for (const at of PAGES) {
    for (const name of Object.keys(FORMS) as Name[]) {
      const { field, good } = FORMS[name];
      const app = at === PAGES[0];
      for (const [width, height] of [[390, 760], [844, 340]] as const) {
        for (const finger of ["still down", "lifted"] as const) {
          it(`${name}, ${at}, ${width} x ${height}: the page dragged to its end stays there when only the window's height changes, the finger ${finger}`, async () => {
            const f = await openForm(app, name, width, height, 200);
            const lift = await draggedToTheEnd(f, field, good, width, height);
            if (finger === "lifted") await lift();
            // A little above the end, where the browser itself has no reason to move the page of a higher window.
            if (finger === "lifted") await f.page.evaluate(() => scrollBy({ top: -56, behavior: "instant" }));
            await observed(f.page);
            const was = await scrolled(f);
            for (const by of [14, 28, 42, 56, 42, 28, 14, 0, -28, -56, 0]) {
              await f.page.setViewportSize({ width, height: height + by });
              await observed(f.page);
              // The page's own height goes with the window's: one that ends higher up cannot stay.
              const to = Math.min(was, await room(f));
              assert.ok(Math.abs((await scrolled(f)) - to) <= 1, `${by} px: scrolled from ${was} to ${await scrolled(f)} of ${await room(f)}`);
            }
            await f.context.close();
          });
        }

        it(`${name}, ${at}, ${width} x ${height}: a field that was scrolled away from is not brought back by a fit`, async () => {
          // The same page with no focus shows where a page goes that has no field to look after.
          const [f, without] = [await openForm(app, name, width, height, 200), await openForm(app, name, width, height, 200)];
          for (const [what, change] of [
            ["text to 190 %", (p: RiderFake) => riderText(p.page, 190)],
            ["text to 100 %", (p: RiderFake) => riderText(p.page, 100)],
            ["text from 100 to 200 %", (p: RiderFake) => riderText(p.page, 200)],
            ["wider", (p: RiderFake) => p.page.setViewportSize({ width: width + 40, height })],
            ["narrower", (p: RiderFake) => p.page.setViewportSize({ width, height })],
          ] as const) {
            for (const p of [f, without]) {
              await p.page.fill(field, good);
              if (p === without) await p.page.locator(field).blur();
              await p.page.evaluate((s) => scrollBy({ top: document.querySelector(s)!.getBoundingClientRect().bottom + 6, behavior: "instant" }), field);
              await observed(p.page);
            }
            // A page at the ordinary size may be too short for it.
            const away = (await look(f)).bottom < 0;
            for (const p of [f, without]) {
              await change(p);
              await observed(p.page);
            }
            if (!away) continue;
            left[what] = (left[what] ?? 0) + 1;
            assert.equal((await look(f)).focus, field);
            assert.ok(Math.abs((await scrolled(f)) - (await scrolled(without))) <= 1, `${what}: scrolled to ${await scrolled(f)}, and to ${await scrolled(without)} with no focus`);
          }
          await f.context.close();
          await without.context.close();
        });
      }

      it(`${name}, ${at}: a fit moves nothing while a finger scrolls the page, though some of the field shows`, async () => {
        const went: number[] = [];
        for (const focus of [true, false]) {
          const f = await openForm(app, name, 844, 340, 200);
          await f.page.fill(field, good);
          if (!focus) await f.page.locator(field).blur();
          await topOfScreen(f);
          await observed(f.page);
          const s = await f.page.locator(field).evaluate((e) => e.getBoundingClientRect().toJSON() as { top: number; height: number });
          // The browser takes up to 15 px of a drag before it scrolls.
          const lift = await drag(f, s.top + s.height / 2 + 8, { x: 838, y: 330 });
          assert.ok((await scrolled(f)) > 0, "the finger did not scroll the page: the case shows nothing");
          // How far a drag gets differs by some pixels from one to the next: both pages go on from one place, the finger still down.
          await f.page.evaluate((to) => scrollTo({ top: to, behavior: "instant" }), s.top + s.height / 2);
          await observed(f.page);
          const top = await f.page.locator(field).evaluate((e) => e.getBoundingClientRect().top);
          assert.ok(top < -5 && top + s.height > 5, `the field is at ${top}: the case shows nothing`);
          await riderText(f.page, 190);
          went.push(await scrolled(f));
          await lift();
          await f.context.close();
        }
        assert.ok(Math.abs(went[0] - went[1]) <= 1, `scrolled to ${went[0]}, and to ${went[1]} with no focus`);
      });

      it(`${name}, ${at}: Enter in a field that was scrolled away from shows it, and what is wrong`, async () => {
        const f = await openForm(app, name, 640, 360, 200);
        await f.page.fill(field, FORMS[name].bad);
        await f.page.focus(field);
        await f.page.evaluate((q) => scrollBy({ top: document.querySelector(q)!.getBoundingClientRect().bottom + 6, behavior: "instant" }), field);
        await observed(f.page);
        assert.ok((await look(f)).bottom < 0, `the field is at ${JSON.stringify(await look(f))} of ${await room(f)}: the case shows nothing`);
        await enter(f, field);
        await f.page.waitForSelector(`${field}[aria-invalid=true]`);
        assert.deepEqual(await shows(f, field, "refused"), []);
        await f.context.close();
      });
    }
  }

  it("was scrolled away from in the cases above", () => {
    for (const what of ["text to 190 %", "text to 100 %", "wider", "narrower"]) assert.ok(left[what] >= 2, `${what}: ${JSON.stringify(left)}`);
  });
});
