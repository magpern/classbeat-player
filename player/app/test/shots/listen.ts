// What the screen reader tests share: a listener on every live region of a page, and the presenter
// window with a stand-in for its shell.
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { APP_DIR } from "./page.ts";

/** Keeps every non-empty text a live region is given, in order. What the document's HTML holds is in it too, so a test drops what it finds at the opening. */
export const LISTEN = `
  window.__told = [];
  const LIVE = "[role=status], [role=alert], [aria-live]:not([aria-live=off]), output:not([role=none]):not([aria-live=off])";
  const tell = (e) => {
    if (e.closest("[hidden]")) return;
    const words = (e.textContent ?? "").replace(/\\u00a0$/, "").trim();
    if (words !== "") window.__told.push(words);
  };
  new MutationObserver((changes) => {
    const seen = new Set();
    for (const c of changes) {
      const t = c.target.nodeType === 1 ? c.target : c.target.parentElement;
      const region = t?.closest(LIVE);
      if (region) seen.add(region);
      for (const n of c.addedNodes) if (n.nodeType === 1) for (const e of [n, ...n.querySelectorAll(LIVE)]) if (e.matches(LIVE)) seen.add(e);
    }
    seen.forEach(tell);
  }).observe(document, { childList: true, characterData: true, subtree: true });
`;
export const listen = (page: Page): Promise<unknown> => page.addInitScript(LISTEN);
export const told = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __told: string[] }).__told.splice(0));

/** The presenter window, its shell answering only the snapshot; `push` is the shell's update. `init` adds to the stand-in bridge. */
export async function presenter(browser: Browser, state: Snapshot, init = ""): Promise<{ page: Page; push(s: Snapshot): Promise<void>; close(): Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript("globalThis.__name = (f) => f;");
  await context.addInitScript(`
    window.__state = ${JSON.stringify(state)};
    window.player = new Proxy({}, { get: (_, k) => {
      if (k === "then") return undefined;
      if (k === "getState") return () => Promise.resolve(window.__state);
      if (k === "onUpdate") return (cb) => { window.__push = cb; };
      return (...a) => window.__bridge?.[k]?.(...a) ?? new Promise(() => {});
    } });
  `);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  await page.clock.install();
  await listen(page);
  await page.goto(`file://${join(APP_DIR, "dist", "presenter.html")}`);
  await page.waitForFunction(() => (window as unknown as { __push?: unknown }).__push !== undefined);
  await page.clock.runFor(500);
  return {
    page,
    push: async (s) => {
      await page.evaluate((x) => (window as unknown as { __push: (s: unknown) => void }).__push(x), s);
      await page.clock.runFor(200);
    },
    close: () => context.close(),
  };
}
