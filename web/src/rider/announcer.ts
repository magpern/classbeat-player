// The rider page's one live region (index.html) and what has been told of it: the edge of
// core/spoken.ts. The first page shown is what the person opened: it is not said.
import { say } from "../announce/region.ts";
import { opened, screenOf, tell } from "./core/spoken.ts";
import type { Page, Told } from "./core/spoken.ts";

export class Announcer {
  private told: Told | null = null;
  /** How often Join or Done has been pressed, so the same errors found again are told again. */
  private presses = 0;
  private readonly region: HTMLElement;

  constructor(region: HTMLElement) {
    this.region = region;
  }

  pressed(): void {
    this.presses += 1;
  }

  look(page: Omit<Page, "presses">): void {
    const screen = screenOf({ ...page, presses: this.presses });
    if (this.told === null) {
      this.told = opened(screen);
      return;
    }
    const s = tell(this.told, screen);
    this.told = s.told;
    if (s.words !== null) say(this.region, s.words);
  }
}
