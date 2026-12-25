// A field that has the focus is on the screen after every fit of a page (issue #1363; docs/design/
// rider.md, "Large text"): a form that is refused puts the focus on what is wrong, and the page must
// not scroll it away, wherever the page was scrolled to. In the phone apps' page, which is written in
// its place, and in the browser's, which is put on the screen anew. On the fakes, with a paused clock.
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

        it(`${name}, ${at}, ${width} x ${height}: is on the screen when the text size changes, the phone is turned, and the keyboard opens and closes`, async () => {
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
              wrong.push(...(await shows(f, field, `keyboard, ${h} px high, ${place}`)));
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
    await f.context.close();
  });
});
