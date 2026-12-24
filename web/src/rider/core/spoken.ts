// What the rider page tells a screen reader, and when (docs/design/rider.md, "What a screen reader
// is told"; issue #1295). Pure: no DOM, no I/O, no clock of its own. What was told before and what
// the page holds now go in; the words come out, or "" to empty the region, or null to leave it.
// The least time is src/announce/queue.ts's. Nothing waits in a queue: each event is found again
// from the page's state, so what stopped being so is never said.
//
// What a sensor measures is not here at all: of a sensor only its id comes in, and only fixed words
// go out (rules 6, 9 and 13).
import { turn } from "../../announce/queue.ts";
import type { Say, There } from "../../announce/queue.ts";
import type { Sensors } from "../../sensors/core/readings.ts";
import { PLATE_WORDS } from "./join.ts";
import type { FieldName, Form } from "./join.ts";
import { PLATES } from "./sensor-view.ts";
import { RECONNECTING } from "./view.ts";
import type { LiveView } from "./view.ts";

export const JOINING = "Getting you into the class";
export const SENSOR_BACK = "Sensor back";

/** Of the sensors: ids only, never a name or a reading. */
export interface Heard {
  readonly lost: readonly string[];
  /** Connected and not lost. */
  readonly held: readonly string[];
  /** "Could not connect" is the plate shown. */
  readonly failed: boolean;
}

export const NO_SENSORS_HEARD: Heard = { lost: [], held: [], failed: false };

/** What there is to hear of the sensors: which are lost, never what they read. */
export function heardOf(s: Sensors): Heard {
  const lost = s.devices.filter((d) => d.lost).map((d) => d.id);
  // The plate shows one thing: a lost sensor goes before a sensor that could not be connected.
  return { lost, held: s.devices.filter((d) => !d.lost).map((d) => d.id), failed: s.failed && !s.choosing && lost.length === 0 };
}

export interface Screen extends Heard {
  readonly at: number;
  /** "Reconnecting" or "Waiting for the instructor", while the page says so. */
  readonly link: string | null;
  /** "Joined as Anna", on the waiting page. */
  readonly who: string | null;
  readonly joining: boolean;
  /** The words of the join form's plate. */
  readonly plate: string | null;
  /** The field errors now shown, and the number of the press of Join or Done that found them. */
  readonly error: { readonly press: number; readonly words: string } | null;
}

export interface Told {
  readonly there: There<Screen> | null;
  readonly link: string | null;
  readonly who: boolean;
  readonly joining: boolean;
  readonly plate: string | null;
  /** The press whose errors were told. */
  readonly press: number;
  /** The sensors told as lost that are not told as back. */
  readonly lost: readonly string[];
  readonly failed: boolean;
}

const sentence = (head: string, detail: string): string => (/[.!?]$/.test(head) ? `${head} ${detail}` : `${head}. ${detail}`);
const ORDER: readonly FieldName[] = ["code", "nickname", "ftp", "hrmax"];

export interface Page {
  readonly at: number;
  /** What the live session shows; null: the join form, or a page without a session. */
  readonly view: LiveView | null;
  /** The join form as shown; null where no form is. */
  readonly form: Form | null;
  /** How often Join or Done has been pressed. */
  readonly presses: number;
  readonly sensors: Heard;
}

/** What there is to hear of a page. */
export function screenOf(p: Page): Screen {
  const v = p.view;
  const link = v?.kind === "run" ? v.top.alert : v?.kind === "waiting" && v.down ? RECONNECTING : null;
  const f = v === null || v.kind === "joining" ? p.form : null;
  const joining = v?.kind === "joining" || f?.busy === true;
  const errors = p.form ? ORDER.flatMap((n) => p.form!.errors[n] ?? []) : [];
  return {
    ...p.sensors,
    at: p.at,
    link,
    who: v?.kind === "waiting" ? v.who : null,
    joining,
    plate: f && !joining && f.plate ? sentence(...PLATE_WORDS[f.plate]) : null,
    error: errors.length ? { press: p.presses, words: errors.join(" ") } : null,
  };
}

/** The state the page opens on: told of, and nothing said. */
export const opened = (s: Screen): Told => ({
  there: null,
  link: s.link,
  who: s.who !== null,
  joining: s.joining,
  plate: s.plate,
  press: s.error?.press ?? 0,
  lost: s.lost,
  failed: s.failed,
});

/** What is no longer so is forgotten, so it is told when it happens again. */
function seen(t: Told, s: Screen): Told {
  return {
    ...t,
    link: s.link === null ? null : t.link,
    who: t.who && s.who !== null,
    joining: t.joining && s.joining,
    plate: s.plate === null ? null : t.plate,
    // A sensor that was removed is not told as back.
    lost: t.lost.filter((id) => s.lost.includes(id) || s.held.includes(id)),
    failed: t.failed && s.failed,
  };
}

interface Next extends Say<Screen> {
  readonly told: Told;
}

/** The next words, what matters most first: the class, then the answer to a press, then the sensors. */
function next(t: Told, s: Screen): Next | null {
  const { link, who, plate, error } = s;
  if (link !== null && link !== t.link) return { words: link, still: (n) => n.link === link, told: { ...t, link } };
  if (error && error.press !== t.press) return { words: error.words, still: (n) => n.error?.press === error.press, told: { ...t, press: error.press } };
  if (plate !== null && plate !== t.plate) return { words: plate, still: (n) => n.plate === plate, told: { ...t, plate } };
  if (s.joining && !t.joining) return { words: JOINING, still: (n) => n.joining, told: { ...t, joining: true } };
  if (who !== null && !t.who) return { words: who, still: (n) => n.who !== null, told: { ...t, who: true } };
  if (s.lost.some((id) => !t.lost.includes(id))) return { words: PLATES.lost[0], still: (n) => n.lost.length > 0, told: { ...t, lost: [...new Set([...t.lost, ...s.lost])] } };
  if (s.failed && !t.failed) return { words: PLATES.failed[0], still: (n) => n.failed, told: { ...t, failed: true } };
  const back = t.lost.filter((id) => s.held.includes(id));
  if (back.length === 0) return null;
  return { words: SENSOR_BACK, still: (n) => back.some((id) => n.held.includes(id)), told: { ...t, lost: t.lost.filter((id) => !back.includes(id)) } };
}

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

/** What to do with the region for the page now, after what was told before. */
export function tell(before: Told, screen: Screen): Spoken {
  const t = seen(before, screen);
  const r = turn(t.there, screen, screen.at, () => next(t, screen));
  return { told: { ...(r.said ? r.said.told : t), there: r.there }, words: r.words };
}
