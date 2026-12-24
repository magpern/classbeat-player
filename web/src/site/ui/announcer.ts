// The website's one live region (index.html) and what has been told of it: the edge of
// core/spoken.ts. A notice is an element with `data-say` (kit.ts) holding its words. The first
// look is the page as the person opened it: it is not said.
import { say } from "../../announce/region.ts";
import { opened, tell } from "../core/spoken.ts";
import type { Kind, Screen, Told } from "../core/spoken.ts";

const LOOK_MS = 250;

/**
 * Call once, after the first page is drawn and after onBroughtBack (brought-back.ts): a page brought
 * back is drawn before it is looked at here, and is as one just opened.
 */
export function announce(): void {
  const region = document.getElementById("spoken")!;
  const screen = (): Screen => ({
    at: performance.now(),
    notices: [...document.querySelectorAll<HTMLElement>("main [data-say]")].map((e) => ({ event: Number(e.dataset.event ?? 0), kind: e.dataset.kind as Kind, words: e.dataset.say! })),
  });
  /** Null while the page is left: nothing is said, and nothing waits. */
  let told: Told | null = opened(screen());
  window.addEventListener("pagehide", () => {
    told = null;
    say(region, "");
  });
  window.addEventListener("pageshow", () => {
    told ??= opened(screen());
  });
  setInterval(() => {
    if (told === null) return;
    const s = tell(told, screen());
    told = s.told;
    if (s.words !== null) say(region, s.words);
  }, LOOK_MS);
}
