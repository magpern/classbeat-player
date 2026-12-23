// The class list measures what it paints (the Swedebeat plate's form, the scroll to the selected
// class), so it paints only once its fonts are in (#1160). Headless Chrome with the font requests held
// back until the page has had every chance to paint, and no polls: what the first paint measured stays.
// Needs `npm run build` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchChrome, openList } from "./page.ts";
import { STATES } from "./states.ts";

let browser: Browser;
before(async () => {
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

const state = (name: string) => STATES.find((s) => s.name === name)!.view;

/** Holds every font until two frames after the page's script has run. */
async function lateFonts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.setInterval = (() => 0) as unknown as typeof window.setInterval;
    new MutationObserver((_, o) => {
      if (document.getElementById("app")?.dataset.body === undefined) return;
      (window as unknown as { __painted: string[] }).__painted = [...document.fonts].map((f) => f.status);
      o.disconnect();
    }).observe(document, { subtree: true, attributes: true });
  });
  const cdp = await page.context().newCDPSession(page);
  const held: string[] = [];
  let open = false;
  const pass = (requestId: string): void => void cdp.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
  cdp.on("Fetch.requestPaused", (e) => (open ? pass(e.requestId) : held.push(e.requestId)));
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*.woff2" }] });
  page.once("domcontentloaded", () => {
    void page
      .evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      .then(() => {
        assert.ok(held.length > 0, "no font request was held");
        open = true;
        held.forEach(pass);
      });
  });
}

for (const name of ["sw-reconnect", "pinned-newer"]) {
  test(`${name}: with slow fonts the first paint still measures with them`, { timeout: 60_000 }, async () => {
    const o = await openList(browser, [1000, 720], state(name), "no-preference", null, lateFonts);
    try {
      const painted = await o.page.evaluate(() => (window as unknown as { __painted: string[] }).__painted);
      assert.deepEqual([...new Set(painted)], ["loaded"]);
      if (name === "sw-reconnect") assert.match((await o.page.textContent("#mix-slot .plate .dt")) ?? "", /Swedebeat classes play on the manual clock/);
    } finally {
      await o.close();
    }
  });
}
