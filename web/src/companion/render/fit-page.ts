// The fit of a page without the class (the entry, connecting, lost and ended pages): its keys'
// words, and the lines of the zone name the lost page shows. Again once the fonts are in.
import { blankPastLines } from "../../room/past-lines.ts";
import { fitOnceFontsIn } from "./font-refit.ts";
import { fitKeys } from "./key-words.ts";

/** `again`: called once the fonts now on their way are in. */
export function fitPage(page: HTMLElement, again: () => void): void {
  fitKeys(page);
  blankPastLines(page);
  fitOnceFontsIn(again);
}
