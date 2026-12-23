// The class list measures what it paints (the Swedebeat plate's form, the scroll to the selected
// class), so it paints once its fonts are in, and never later than FONT_WAIT_MS (#1160). Headless
// Chrome with the font requests answered late, never, badly or not at all. The page's polls are off
// and the bound's timer is fired by the test, so nothing here depends on how fast the machine is.
// Needs `npm run build` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, CDPSession, Page } from "playwright-core";
import { FONT_WAIT_MS } from "../../src/renderer/list-measure.ts";
import { launchChrome, openList } from "./page.ts";
import type { Opened } from "./page.ts";
import { STATES } from "./states.ts";

let browser: Browser;
before(async () => {
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

const SIZE = [1000, 720] as const;
const state = (name: string) => STATES.find((s) => s.name === name)!.view;
const FULL = /Swedebeat classes play on the manual clock/;

type Faces = "late" | "held" | "missing" | "damaged";

interface Probe {
  __bound?: () => void;
  __painted?: string[];
  __polls: number[];
}

interface Fonts extends Opened {
  /** Answers every held font request and waits until the page has taken the faces in. */
  release(): Promise<void>;
  /** Fires the bound's timer, which the test holds, and waits for the paint. */
  bound(): Promise<void>;
}

const frames = (page: Page): Promise<unknown> => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** The class list with its fonts answered as `faces` says: "late" is two frames after the page's script has run. */
async function open(name: string, faces: Faces): Promise<Fonts> {
  const held: string[] = [];
  let cdp!: CDPSession;
  let released = faces !== "late" && faces !== "held";
  const pass = (requestId: string): void => void cdp.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
  const release = (): void => {
    released = true;
    held.splice(0).forEach(pass);
  };
  const prepare = async (page: Page): Promise<void> => {
    await page.addInitScript((wait) => {
      const w = window as unknown as Probe;
      w.__polls = [];
      window.setInterval = ((_: unknown, ms: number) => w.__polls.push(ms)) as unknown as typeof window.setInterval;
      const later = window.setTimeout.bind(window);
      window.setTimeout = ((f: () => void, ms?: number) => (ms === wait ? void (w.__bound = f) : later(f, ms))) as unknown as typeof window.setTimeout;
      new MutationObserver((_, o) => {
        if (document.getElementById("app")?.dataset.body === undefined) return;
        w.__painted = [...document.fonts].map((f) => f.status);
        o.disconnect();
      }).observe(document, { subtree: true, attributes: true });
    }, FONT_WAIT_MS);
    cdp = await page.context().newCDPSession(page);
    cdp.on("Fetch.requestPaused", ({ requestId }) => {
      if (faces === "missing") void cdp.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => undefined);
      else if (faces === "damaged") void cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, body: Buffer.from("not a font").toString("base64") }).catch(() => undefined);
      else if (released) pass(requestId);
      else held.push(requestId);
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*.woff2" }] });
    if (faces === "late") {
      page.once("domcontentloaded", () => {
        void frames(page).then(() => {
          assert.ok(held.length > 0, "no font request was held");
          release();
        });
      });
    }
  };
  // A held font keeps `document.fonts.ready` and the first paint waiting: openList is told not to wait for either.
  const o = await openList(browser, SIZE, state(name), "no-preference", null, prepare, faces !== "held");
  return {
    ...o,
    release: async () => {
      release();
      await o.page.evaluate(() => document.fonts.ready);
      await frames(o.page);
    },
    bound: async () => {
      await o.page.waitForFunction(() => (window as unknown as Probe).__bound !== undefined);
      await o.page.evaluate(() => (window as unknown as Probe).__bound!());
      await o.page.waitForSelector("#app[data-body]");
    },
  };
}

async function using(name: string, faces: Faces, run: (o: Fonts) => Promise<void>): Promise<void> {
  const o = await open(name, faces);
  try {
    await run(o);
    assert.deepEqual(o.errors.filter((e) => !/font|Failed to load resource/i.test(e)), []);
  } finally {
    await o.close();
  }
}

const painted = (o: Opened): Promise<string[]> => o.page.evaluate(() => (window as unknown as Probe).__painted ?? []);
const polls = (o: Opened): Promise<number[]> => o.page.evaluate(() => (window as unknown as Probe).__polls);
const plate = async (o: Opened): Promise<string> => (await o.page.textContent("#mix-slot .plate .dt")) ?? "";
const scroll = (o: Opened): Promise<number> => o.page.evaluate(() => document.getElementById("list")!.scrollTop);
const setScroll = (o: Opened, top: number): Promise<void> => o.page.evaluate((t) => void (document.getElementById("list")!.scrollTop = t), top);
const limit = { timeout: 60_000 };

for (const name of ["sw-reconnect", "pinned-newer"]) {
  test(`${name}: with slow fonts the first paint still measures with them, without waiting for the bound`, limit, async () => {
    await using(name, "late", async (o) => {
      assert.deepEqual([...new Set(await painted(o))], ["loaded"]);
      if (name === "sw-reconnect") assert.match(await plate(o), FULL);
    });
  });
}

// The bound is never fired here: the list must come because the faces have failed, not because time passed.
for (const faces of ["missing", "damaged"] as const) {
  test(`fonts ${faces}: the list is painted and polls as soon as they have failed`, limit, async () => {
    await using("sw-reconnect", faces, async (o) => {
      assert.ok((await o.page.locator(".row").count()) > 0);
      assert.ok(await o.page.isVisible("#mix-slot .plate"));
      assert.equal((await polls(o)).length, 2, "the list polls, beside the update notice");
    });
  });
}

test("fonts that never answer: nothing is painted before the bound, and everything is after it", limit, async () => {
  assert.equal(FONT_WAIT_MS, 1000);
  await using("sw-reconnect", "held", async (o) => {
    await frames(o.page);
    assert.deepEqual(await painted(o), []);
    const before = (await polls(o)).length; // the update notice's own poll
    await o.bound();
    assert.ok((await o.page.locator(".row").count()) > 0);
    assert.ok(await o.page.isVisible("#status-slot"));
    assert.ok(await o.page.isVisible("#mix-slot .plate"));
    assert.equal((await polls(o)).length, before + 1, "the list polls");
  });
});

test("fonts after the bound: the plate and the scroll to the selection are measured again", limit, async () => {
  let top = 0;
  await using("pinned-newer", "late", async (o) => void (top = await scroll(o)));
  assert.ok(top > 7);
  await using("pinned-newer", "held", async (o) => {
    await o.bound();
    // As a fallback font's measure leaves it: the selected row is in view, some pixels off.
    await setScroll(o, top - 7);
    await o.release();
    assert.equal(await scroll(o), top);
  });
  await using("sw-reconnect", "held", async (o) => {
    await o.bound();
    // As a fallback font's measure leaves it where its letters are wider.
    await o.page.evaluate(() => {
      const dt = document.querySelector<HTMLElement>("#mix-slot .plate .dt")!;
      dt.textContent = document.querySelector<HTMLElement>("#mix-slot .plate")!.dataset.short!;
    });
    await o.release();
    assert.match(await plate(o), FULL);
  });
});

test("fonts after the bound leave the list where the instructor scrolled it", limit, async () => {
  await using("pinned-newer", "held", async (o) => {
    await o.bound();
    const before = await scroll(o);
    await o.page.hover("#list");
    await o.page.mouse.wheel(0, -120);
    await o.page.waitForFunction((t) => document.getElementById("list")!.scrollTop < t, before);
    await frames(o.page);
    const mine = await scroll(o);
    await o.release();
    assert.equal(await scroll(o), mine);
  });
});

test("fonts after the bound leave the list where it is once the instructor moved the selection", limit, async () => {
  await using("synced", "held", async (o) => {
    await o.bound();
    await o.page.keyboard.press("End");
    await setScroll(o, 0);
    await o.release();
    assert.equal(await scroll(o), 0);
  });
});
