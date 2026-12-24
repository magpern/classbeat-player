// What a screen reader is given by a page's live regions, for the spec checks: each text that comes
// into any of them, a new element or new words, in order. The page's one region (#spoken) gives its
// words as they are; any other live region is named as such, so a second saying is seen.
import type { Page } from "playwright-core";

/** Records from here on. */
export const listen = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const heard: string[] = [];
    (globalThis as unknown as { __heard: string[] }).__heard = heard;
    const LIVE = "[role=status], [role=alert], [aria-live]";
    const last = new WeakMap<Element, string>();
    for (const e of document.querySelectorAll(LIVE)) last.set(e, e.textContent ?? "");
    const first = document.getElementById("spoken");
    new MutationObserver(() => {
      if (first && !first.isConnected) heard.push("the region left the document");
      for (const e of document.querySelectorAll(LIVE)) {
        const words = e.textContent ?? "";
        if (last.get(e) === words) continue;
        last.set(e, words);
        if (words) heard.push(e.id === "spoken" ? words.replace(/\u00a0$/, "") : `another live region: ${words}`);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });

/** What was heard since the last call. */
export const heard = (page: Page): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { __heard: string[] }).__heard.splice(0));

/** The live regions now on the page. */
export const liveRegions = (page: Page): Promise<string[]> => page.evaluate(() => Array.from(document.querySelectorAll("[role=status], [role=alert], [aria-live]"), (e) => e.id || e.className));
