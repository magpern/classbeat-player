// What rider mode's page has to tell (docs/design/app-rider-join.md, "What a screen reader is told";
// issue #1295). Pure: no DOM, no I/O. The page's state as the rider page's rule reads it
// (web/src/rider/core/spoken.ts decides when), with the app's own visible words. What the focus
// reads as it moves (a new page's heading, "Class complete", "Leave the class?") is not told again.
import type { FieldName } from "../../../../web/src/rider/core/join.ts";
import { PLATE_WORDS } from "../../../../web/src/rider/core/join.ts";
import { JOINING, NO_SENSORS_HEARD } from "../../../../web/src/rider/core/spoken.ts";
import type { Heard, Screen } from "../../../../web/src/rider/core/spoken.ts";
import { liveView, RECONNECTING } from "../../../../web/src/rider/core/view.ts";
import { noticeWords } from "../../../../web/src/site/core/spoken.ts";
import { ENDING_WORDS, livePlate } from "./flow.ts";
import type { Flow } from "./flow.ts";

export { JOINING };

export interface Shown {
  readonly flow: Flow;
  readonly at: number;
  /** My numbers is open. */
  readonly sheet: boolean;
  /** The words of step 1's "Still in rider mode" plate, while it shows. */
  readonly strip: string | null;
  readonly sensors: Heard;
  /** How often Continue, Join or Done has been pressed. */
  readonly presses: number;
}

const ORDER: readonly FieldName[] = ["code", "nickname", "ftp", "hrmax"];

/** What there is to hear of the page. */
export function screenOf(p: Shown): Screen {
  const f = p.flow;
  const v = f.live ? liveView(f.live, p.at, f.nickname, f.mine) : null;
  // Over for this rider: nothing of the class, the sensors or the fields is told after that.
  const done = v?.kind === "run" && v.done;
  const ending = f.screen === "code" && f.ending ? ENDING_WORDS[f.ending] : null;
  const quiet = { at: p.at, end: ending && noticeWords(...ending), link: null, who: null, waiting: false, joining: false, plate: null, error: null };
  if (done) return { ...NO_SENSORS_HEARD, again: p.sensors.again, ...quiet };
  const joining = v?.kind === "joining" || f.form.busy;
  const form = f.screen === "code" || (f.screen === "details" && !f.form.busy) || (p.sheet && f.screen === "live");
  const errors = form ? ORDER.flatMap((n) => f.form.errors[n] ?? []) : [];
  const formPlate = f.screen === "details" && !joining && f.form.plate ? noticeWords(...PLATE_WORDS[f.form.plate]) : null;
  return {
    ...p.sensors,
    ...quiet,
    link: v?.kind === "run" ? v.top.alert : v?.kind === "waiting" && v.down ? RECONNECTING : livePlate(f, p.at),
    // The waiting page's heading has the focus, which reads it; the line under it is told.
    who: v?.kind === "waiting" ? v.who : v?.kind === "run" ? v.top.who : null,
    waiting: v?.kind === "waiting",
    joining,
    plate: f.screen === "code" ? p.strip : formPlate,
    error: errors.length ? { press: p.presses, words: errors.join(" ") } : null,
  };
}
