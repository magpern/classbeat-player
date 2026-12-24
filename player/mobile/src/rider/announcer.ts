// Rider mode's one live region (page.ts) and what has been told of it: the edge of rider/spoken.ts
// and of the rider page's rule. The first look is the page as it was opened: it is not said.
import { say } from "../../../../web/src/announce/region.ts";
import { opened, tell } from "../../../../web/src/rider/core/spoken.ts";
import type { Told } from "../../../../web/src/rider/core/spoken.ts";
import { screenOf } from "./spoken.ts";
import type { Shown } from "./spoken.ts";

export class Announcer {
  private told: Told | null = null;
  private presses = 0;
  private readonly region: HTMLElement;

  constructor(region: HTMLElement) {
    this.region = region;
  }

  /** Continue, Join or Done: the same errors found again are told again. */
  pressed(): void {
    this.presses += 1;
  }

  look(page: Omit<Shown, "presses">): void {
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
