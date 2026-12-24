// Leaving a page and coming Back to it in a browser that keeps pages, and what a person can see
// from the moment the page is shown again: every frame, before the page's own handlers run too.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/** What one frame shows: its lines of text and the values of its fields. */
export interface Frame {
  readonly lines: readonly string[];
  readonly scroll: number;
}
interface Watch {
  readonly frames: Frame[];
  see(): void;
}
/** null from the moment the page is left until it is shown again; "loaded" on a page that was loaded, not kept. */
type Watched = { __back: Watch | "loaded" | null };

/**
 * An init script. It is registered before the page's own script, so its `pageshow` listener runs
 * before the page's: the first frame is the page exactly as the browser kept it.
 */
export function watchBroughtBack(): void {
  const watched = globalThis as unknown as Watched;
  const frames: Frame[] = [];
  const see = (): void => {
    const shown = (e: Element): boolean => getComputedStyle(e).visibility === "visible" && e.getClientRects().length > 0;
    // innerText leaves out what is hidden.
    const text = document.body.innerText.split("\n");
    const values = [...document.querySelectorAll("input")].filter(shown).map((i) => i.value);
    frames.push({ lines: [...text, ...values].map((l) => l.trim()).filter((l) => l !== ""), scroll: Math.round(scrollY) });
  };
  const each = (): void => {
    see();
    requestAnimationFrame(each);
  };
  watched.__back = null;
  window.addEventListener("pagehide", () => (watched.__back = null));
  window.addEventListener("pageshow", (e) => {
    watched.__back = e.persisted ? { frames, see } : "loaded";
    if (e.persisted) each();
  });
}

/** The lines the page shows now. */
export const linesNow = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...document.body.innerText.split("\n"), ...[...document.querySelectorAll("input")].map((i) => i.value)].map((l) => l.trim()).filter((l) => l !== ""));

/** Goes to `elsewhere` by a full load, then Back. Fails when the browser did not keep the page. */
export async function awayAndBack(page: Page, elsewhere: string): Promise<void> {
  // Chrome often does not keep a page left with a field focused (its reason: IgnoreEventAndEvict), or in full screen.
  await page.evaluate(() => new Promise<void>((done) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  }));
  await page.goto(elsewhere);
  await page.goBack({ waitUntil: "commit" });
  // The page itself says when it is shown: the browser's "commit" comes before its `pageshow`.
  // A page that goes on to Sign in has left its address by then, so only `elsewhere` is ruled out.
  const shown = await page.waitForFunction((away) => location.href !== away && (globalThis as unknown as Watched).__back, elsewhere);
  assert.notEqual(await shown.evaluate((w) => w === "loaded"), true, "the browser kept the page");
}

/** Every frame since the page was shown again, the one on screen now included. */
export const framesSince = (page: Page): Promise<readonly Frame[]> =>
  page.evaluate(() => {
    const w = (globalThis as unknown as Watched).__back;
    if (w === null || w === "loaded") throw new Error("the page was not brought back");
    w.see();
    return w.frames;
  });
