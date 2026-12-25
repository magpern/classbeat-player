// What on the class view can change the room the parts above the keys take (companion.md, "Fitting
// text"): everything they show but the values of the running times. Pure. The page fits the view
// again when this changes, and not for the running clock alone.
import type { RunView } from "./view.ts";

/**
 * A running time counts by its number of characters: the countdown's and the class time's digits
 * stand in cells of one width, and the time to the song is fitted with the widest digit.
 */
const still = (time: string): string => time.replace(/\d/g, "0");

export function layoutWords({ top, gel, clock, cue, coming }: RunView): string {
  return JSON.stringify([
    { ...top, time: still(top.time) },
    gel,
    clock && { ...clock, time: still(clock.time), song: clock.song && { ...clock.song, when: still(clock.song.when) } },
    cue,
    coming,
  ]);
}
