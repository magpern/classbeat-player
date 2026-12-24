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
import type { SensorEvent, Sensors } from "../../sensors/core/readings.ts";
import { PLATE_WORDS } from "./join.ts";
import type { FieldName, Form } from "./join.ts";
import { PLATES } from "./sensor-view.ts";
import { RECONNECTING, WAITING } from "./view.ts";
import type { LiveView } from "./view.ts";

export const JOINING = "Getting you into the class";
export const SENSOR_BACK = "Sensor back";
/** The pages that end a visit, said as they are reached (docs/design/rider.md). */
export const END_WORDS = {
  not_joined: "Could not join. Check the code with your instructor.",
  no_connection: "No connection. Check your phone's network, then try again.",
  removed: "The instructor removed you from this class. To join again, scan the code on the room screen.",
  ended: "The class has ended. You can close this page.",
  complete: "Class complete. Thank you for riding.",
} as const;
/** How long the waiting page has stood before it is told: a running class's state follows the welcome at once. */
export const WAITING_SETTLES_MS = 500;

/** Of the sensors: ids only, never a name or a reading. */
export interface Heard {
  readonly lost: readonly string[];
  /** Connected and not lost. */
  readonly held: readonly string[];
  /** "Could not connect" is the plate shown. */
  readonly failed: boolean;
  /** How often a Reconnect has failed: the plate stays "Sensor lost". */
  readonly again: number;
}

export const NO_SENSORS_HEARD: Heard = { lost: [], held: [], failed: false, again: 0 };

/**
 * Whether this event is a Reconnect that failed: the first loss of a lost sensor since its Reconnect.
 * The browser can report one failure twice (the link it closes, and the reading that did not start).
 */
export const reconnectFailed = (before: Sensors, e: SensorEvent): boolean => e.type === "lost" && before.devices.some((d) => d.id === e.id && d.lost && d.retrying === true);

/** What there is to hear of the sensors: which are lost, never what they read. */
export function heardOf(s: Sensors, again = 0): Heard {
  const lost = s.devices.filter((d) => d.lost).map((d) => d.id);
  // The plate shows one thing: a lost sensor goes before a sensor that could not be connected.
  return { lost, held: s.devices.filter((d) => !d.lost).map((d) => d.id), failed: s.failed && !s.choosing && lost.length === 0, again };
}

export interface Screen extends Heard {
  readonly at: number;
  /** The words of a page that ends the visit; with them there is nothing else to tell. */
  readonly end: string | null;
  /** "Reconnecting" or "Waiting for the instructor", while the class view or the waiting page says so. */
  readonly link: string | null;
  /** "Joined as Anna", in the class; on the waiting page it goes with that page's own words. */
  readonly who: string | null;
  readonly waiting: boolean;
  readonly joining: boolean;
  /** The words of the join form's plate. */
  readonly plate: string | null;
  /** The field errors now shown, and the number of the press of Join or Done that found them. */
  readonly error: { readonly press: number; readonly words: string } | null;
}

export interface Told {
  readonly there: There<Screen> | null;
  readonly end: string | null;
  readonly link: string | null;
  readonly who: boolean;
  /** Since when the waiting page has stood. */
  readonly waitingSince: number | null;
  readonly joining: boolean;
  readonly plate: string | null;
  /** The press whose errors were told. */
  readonly press: number;
  /** The sensors told as lost that are still lost. */
  readonly lost: readonly string[];
  /** The sensors told as lost that are connected again, not yet told. */
  readonly back: readonly string[];
  readonly failed: boolean;
  readonly again: number;
}

const sentence = (head: string, detail: string): string => (/[.!?]$/.test(head) ? `${head} ${detail}` : `${head}. ${detail}`);
const ORDER: readonly FieldName[] = ["code", "nickname", "ftp", "hrmax"];

export interface Page {
  readonly at: number;
  /** What the live session shows; null: the join form, or a page without a session. */
  readonly view: LiveView | null;
  /** The join form as shown; null where no form is. */
  readonly form: Form | null;
  /** The join was refused or got no answer: that page is shown. */
  readonly refused: "not_joined" | "no_connection" | null;
  /** How often Join or Done has been pressed. */
  readonly presses: number;
  readonly sensors: Heard;
}

function endOf(p: Page): string | null {
  const v = p.view;
  if (!v) return p.refused && END_WORDS[p.refused];
  if (v.kind === "removed" || v.kind === "ended") return END_WORDS[v.kind];
  return v.kind === "run" && v.done ? END_WORDS.complete : null;
}

/** What there is to hear of a page. */
export function screenOf(p: Page): Screen {
  const v = p.view;
  const end = endOf(p);
  const nothing = { at: p.at, end, link: null, who: null, waiting: false, joining: false, plate: null, error: null };
  // The class is over for this page (or the rider was away too long): nothing of it, of the
  // sensors or of the fields is told after that.
  if (end !== null || v?.kind === "lapsed") return { ...NO_SENSORS_HEARD, again: p.sensors.again, ...nothing };
  const f = v === null || v.kind === "joining" ? p.form : null;
  const joining = v?.kind === "joining" || f?.busy === true;
  const errors = p.form ? ORDER.flatMap((n) => p.form!.errors[n] ?? []) : [];
  return {
    ...p.sensors,
    ...nothing,
    link: v?.kind === "run" ? v.top.alert : v?.kind === "waiting" && v.down ? RECONNECTING : null,
    who: v?.kind === "waiting" ? `${v.who}. ${WAITING}` : v?.kind === "run" ? v.top.who : null,
    waiting: v?.kind === "waiting",
    joining,
    plate: f && !joining && f.plate ? sentence(...PLATE_WORDS[f.plate]) : null,
    error: errors.length ? { press: p.presses, words: errors.join(" ") } : null,
  };
}

/** The state the page opens on: told of, and nothing said. */
export const opened = (s: Screen): Told => ({
  there: null,
  end: s.end,
  link: s.link,
  who: s.who !== null,
  waitingSince: null,
  joining: s.joining,
  plate: s.plate,
  press: s.error?.press ?? 0,
  lost: s.lost,
  back: [],
  failed: s.failed,
  again: s.again,
});

/** What is no longer so is forgotten, so it is told when it happens again. */
function seen(t: Told, s: Screen): Told {
  return {
    ...t,
    end: s.end === null ? null : t.end,
    link: s.link === null ? null : t.link,
    who: t.who && s.who !== null,
    waitingSince: s.waiting ? (t.waitingSince ?? s.at) : null,
    joining: t.joining && s.joining,
    plate: s.plate === null ? null : t.plate,
    lost: t.lost.filter((id) => s.lost.includes(id)),
    // A sensor that was removed is not told as back.
    back: [...new Set([...t.back, ...t.lost])].filter((id) => s.held.includes(id)),
    failed: t.failed && s.failed,
    again: s.lost.length === 0 ? s.again : t.again,
  };
}

interface Next extends Say<Screen> {
  readonly told: Told;
}

/** The next words, what matters most first: the end, the class, the answer to a press, the sensors. */
function next(t: Told, s: Screen): Next | null {
  const { end, link, who, plate, error } = s;
  if (end !== null && end !== t.end) return { words: end, still: (n) => n.end === end, told: { ...t, end } };
  if (link !== null && link !== t.link) return { words: link, still: (n) => n.link === link, told: { ...t, link } };
  if (error && error.press !== t.press) return { words: error.words, still: (n) => n.error?.press === error.press, told: { ...t, press: error.press } };
  if (plate !== null && plate !== t.plate) return { words: plate, still: (n) => n.plate === plate, told: { ...t, plate } };
  if (s.joining && !t.joining) return { words: JOINING, still: (n) => n.joining, told: { ...t, joining: true } };
  const settled = !s.waiting || s.at - (t.waitingSince ?? s.at) >= WAITING_SETTLES_MS;
  if (who !== null && !t.who && settled) return { words: who, still: (n) => n.who === who, told: { ...t, who: true } };
  if (s.lost.some((id) => !t.lost.includes(id))) return { words: PLATES.lost[0], still: (n) => n.lost.length > 0, told: { ...t, lost: s.lost } };
  if (s.failed && !t.failed) return { words: PLATES.failed[0], still: (n) => n.failed, told: { ...t, failed: true } };
  if (s.again > t.again && s.lost.length > 0) return { words: PLATES.failed[0], still: (n) => n.lost.length > 0, told: { ...t, again: s.again } };
  // "Back" only when no sensor is lost any more.
  const { back } = t;
  if (back.length === 0 || s.lost.length > 0) return null;
  return { words: SENSOR_BACK, still: (n) => n.lost.length === 0 && back.some((id) => n.held.includes(id)), told: { ...t, back: [] } };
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
