// The pages a rider leaves from (issue #1199; docs/design/app-rider-join.md, "States"), in headless Chrome
// at the sizes of docs/design/app.md: every key is large enough, apart from the others, on the screen and
// over no text. Pictures at the reference phone's two sizes go to screenshots/ for the Designer.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { buildSite, INSIDE_INSETS, launchChrome, shoot } from "./phone-page.ts";
import { DONE, LOST, RUNNING, Rider, WELCOME_AWAY } from "./rider-page.ts";

const SIZES = [[390, 844], [844, 390], [360, 640], [640, 360], [768, 1024], [1024, 768], ...INSIDE_INSETS] as const;

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

/** `form`: it may scroll down, since the keyboard covers much of a phone (rider.md, R6). `last`: its last key, "Leave" unless said. */
const STATES: Readonly<Record<string, { form?: true; last?: string; keys: readonly string[]; bring: (r: Rider) => Promise<void> }>> = {
  joining: { form: true, keys: ["remember", "leave"], bring: (r) => r.join() },
  "joining-no-connection": {
    form: true,
    keys: ["remember", "leave"],
    bring: async (r) => {
      await r.join();
      await r.answer();
      await r.run(10_250);
    },
  },
  waiting: {
    keys: ["leave"],
    bring: async (r) => {
      await r.join();
      await r.answer();
      await r.frame(WELCOME_AWAY);
    },
  },
  "waiting-reconnecting": {
    keys: ["leave"],
    bring: async (r) => {
      await r.join();
      await r.answer();
      await r.frame(WELCOME_AWAY);
      await r.closed(LOST);
    },
  },
  class: { keys: ["my_numbers", "sensors"], bring: (r) => r.inClass(RUNNING) },
  "my-numbers": {
    form: true,
    keys: ["remember", "forget", "done", "leave"],
    bring: async (r) => {
      await r.inClass(RUNNING);
      await r.tap("My numbers");
    },
  },
  "leave-ask": {
    keys: ["leave", "keep_riding"],
    bring: async (r) => {
      await r.inClass(RUNNING);
      await r.back();
    },
  },
  "sensor-sheet": {
    form: true,
    last: "Done",
    keys: ["done"],
    bring: async (r) => {
      await r.inClass(RUNNING);
      await r.tap("Connect a sensor");
    },
  },
  "class-complete": { keys: ["leave"], bring: (r) => r.inClass(RUNNING, DONE) },
};

/** What is wrong with the page's keys, fields and texts, in words; nothing when all is well. */
const faults = (r: Rider, form: boolean): Promise<string[]> =>
  r.page.evaluate((mayScroll) => {
    const out: string[] = [];
    const name = (e: Element): string => (e.id || e.textContent || e.className).slice(0, 20);
    const targets = [...document.querySelectorAll("button, input")];
    const boxes = targets.map((e) => e.getBoundingClientRect());
    const apart = (a: DOMRect, b: DOMRect): number => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
    const { scrollWidth, scrollHeight } = document.documentElement;
    if (scrollWidth > innerWidth) out.push(`scrolls sideways: ${scrollWidth}`);
    if (!mayScroll && scrollHeight > innerHeight) out.push(`scrolls down: ${scrollHeight}`);
    targets.forEach((t, i) => {
      const a = boxes[i]!;
      if (a.height < 63.5 || a.width < 63.5) out.push(`${name(t)} is ${a.width} x ${a.height}`);
      if (!mayScroll && (a.top < 0 || a.bottom > innerHeight + 0.5)) out.push(`${name(t)} is off the screen`);
      boxes.slice(i + 1).forEach((b, k) => apart(a, b) < 11.5 && out.push(`${name(t)} and ${name(targets[i + 1 + k]!)} are ${apart(a, b)} px apart`));
      for (const text of document.querySelectorAll("[data-tier]")) {
        const b = text.getBoundingClientRect();
        if (!t.contains(text) && text !== t && b.width > 0 && apart(a, b) < 0) out.push(`${name(t)} covers "${name(text)}"`);
      }
    });
    return out;
  }, form);

for (const [state, { form, last = "Leave", keys, bring }] of Object.entries(STATES)) {
  test(`${state}: its keys, at every size`, async () => {
    for (const size of SIZES) {
      const r = await Rider.open(browser, site.dir, "web", size);
      await bring(r);
      const label = `${state} at ${size}`;
      assert.deepEqual(await r.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-action]")].map((e) => e.dataset.action)), keys, label);
      assert.deepEqual(await faults(r, form === true), [], label);
      if (size[0] === 390 || size[0] === 844) await shoot(r.page, `rider-${state}-${size[0]}x${size[1]}`);
      if (form && size[0] !== 390) {
        // A form longer than the screen: its last key can be reached.
        await r.key(last).evaluate((k) => k.scrollIntoView({ block: "end" }));
        const box = (await r.key(last).boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= size[1] + 0.5, `${label}: ${JSON.stringify(box)}`);
        if (size[0] === 844) await shoot(r.page, `rider-${state}-foot-${size[0]}x${size[1]}`);
      }
      await r.close();
    }
  });
}
