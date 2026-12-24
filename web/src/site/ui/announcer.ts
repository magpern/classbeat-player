// The website's one live region (index.html) and what has been told of it: the edge of
// core/spoken.ts. A notice is an element with `data-say` (kit.ts) holding its words. The first
// look is the page as the person opened it: it is not said.
import { say } from "../../announce/region.ts";
import { opened, tell } from "../core/spoken.ts";
import type { Kind, Screen, Told } from "../core/spoken.ts";

const LOOK_MS = 250;

/** Call once, after the first page is drawn. */
export function announce(): void {
  const region = document.getElementById("spoken")!;
  const ids = new WeakMap<Element, number>();
  let last = 0;
  const idOf = (e: Element): number => ids.get(e) ?? (ids.set(e, ++last), last);
  const screen = (): Screen => ({
    at: performance.now(),
    notices: [...document.querySelectorAll<HTMLElement>("main [data-say]")].map((e) => ({ id: idOf(e), kind: e.dataset.kind as Kind, words: e.dataset.say! })),
  });
  let told: Told = opened(screen());
  setInterval(() => {
    const s = tell(told, screen());
    told = s.told;
    if (s.words !== null) say(region, s.words);
  }, LOOK_MS);
}
