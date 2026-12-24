// The rider page's rule for a screen reader (src/rider/core/spoken.ts) over many orders of events,
// from fixed seeds: only fixed words are said, never a number, a zone, a name or a measure; no
// words leave the region before their time and what stays past it is so; nothing is said more often
// than it happened; and when all is quiet, what is so has been said. The states are free, since
// anyone may change the class, and the sensors read anything.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { leastMs } from "../../src/announce/queue.ts";
import { NO_NUMBERS } from "../../src/rider/core/effort-calc.ts";
import { startLive, step } from "../../src/rider/core/session.ts";
import type { Event, Live } from "../../src/rider/core/session.ts";
import { END_WORDS, heardOf, opened, reconnectFailed, screenOf, tell } from "../../src/rider/core/spoken.ts";
import type { Told } from "../../src/rider/core/spoken.ts";
import { liveView } from "../../src/rider/core/view.ts";
import type { RiderState } from "../../src/rider/core/wire.ts";
import { NO_SENSORS, step as sensorStep } from "../../src/sensors/core/readings.ts";
import type { Measure, SensorEvent, Sensors } from "../../src/sensors/core/readings.ts";
import { examples } from "../lib/live-examples.ts";

const SEEDS = 600;
const EVENTS = 80;
const base = examples("rider-state", "valid").map((e) => e.value as RiderState).find((s) => s.status === "running") as RiderState;

const RECONNECTING = "Reconnecting";
const WAITING = "Waiting for the instructor";
const JOINED = "Joined as Anna";
const WAITING_PAGE = "Joined as Anna. Waiting for the instructor";
const JOINING = "Getting you into the class";
const LOST = "Sensor lost";
const BACK = "Sensor back";
const FAILED = "Could not connect";
const ENDS: readonly string[] = [END_WORDS.removed, END_WORDS.ended, END_WORDS.complete];
/** All the page may ever say in a class: no number, zone, name or measure can be among them. */
const ALL = [RECONNECTING, WAITING, JOINED, WAITING_PAGE, JOINING, LOST, BACK, FAILED, ...ENDS];
const IDS = ["strap-1", "bike-22", "belt-333"];

/** A small fixed-seed generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Written out here, apart from the page's own rule: whether the plate is "Could not connect". */
const failedShown = (s: Sensors): boolean => s.failed && !s.choosing && !s.devices.some((d) => d.lost);

/** Written out apart too: the page that ends the visit, if one is shown. */
const endShown = (l: Live): string | null => (l.gone === "removed" ? END_WORDS.removed : l.gone === "ended" ? END_WORDS.ended : l.state?.status === "ended" ? END_WORDS.complete : null);
const over = (l: Live): boolean => l.gone === "lapsed" || endShown(l) !== null;

/** Written out here, apart from the page's own rule: what the page says of the link. */
function linkOf(l: Live): string | null {
  if (over(l)) return null;
  const down = l.conn !== "open" || !l.welcomed;
  const away = (l.conn === "open" && l.welcomed && !l.hostIn) || l.awayAt !== null;
  if (l.state) return away ? WAITING : down ? RECONNECTING : null;
  return l.joined && down ? RECONNECTING : null;
}

const totals = Object.fromEntries(ALL.map((w) => [w, 0])) as Record<string, number>;

function run(seed: number): void {
  const rand = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  let l = startLive();
  let s: Sensors = NO_SENSORS;
  let told: Told | null = null;
  let at = 1000;
  let seq = 0;
  let again = 0;
  /** A rider may come back to a class after being away; the words of the last class are then past. */
  let classes = 1;
  let written = { words: "", at: 0 };
  let region = "";
  const heard: Record<string, number> = {};
  const happened: Record<string, number> = {};
  const count = (to: Record<string, number>, key: string | null): void => void (key !== null && (to[key] = (to[key] ?? 0) + 1));
  /** Lost at some time, so it may be told as back. */
  const everLost = new Set<string>();
  const log: string[] = [];
  const where = (): string => `seed ${seed}: ${log.slice(-12).join(" | ")}`;

  const draw = (): void => {
    const sensors = heardOf(s, again);
    const screen = screenOf({ at, view: liveView(l, at, "Anna", NO_NUMBERS), form: null, refused: null, presses: 0, sensors });
    if (!told) {
      told = opened(screen);
      return;
    }
    const r = tell(told, screen);
    told = r.told;
    if (r.words !== null) {
      if (written.words) assert.ok(at - written.at >= leastMs(written.words), `"${written.words}" left after ${at - written.at} ms; ${where()}`);
      region = r.words.replace(/\u00a0$/, "");
      written = { words: region, at };
      if (region) {
        assert.ok(ALL.includes(region), `"${region}" is none of the fixed words; ${where()}`);
        count(heard, region);
        totals[region] += 1;
        log.push(`${at} "${region}"`);
      }
    }
    if (region && at - written.at >= leastMs(written.words)) {
      const lost = s.devices.some((d) => d.lost);
      const so = ENDS.includes(region)
        ? endShown(l) === region
        : over(l)
          ? false
          : region === RECONNECTING || region === WAITING ? linkOf(l) === region
          : region === JOINED ? l.state !== null
          : region === WAITING_PAGE ? !l.state && l.joined
          : region === JOINING ? !l.joined && !l.state
          : region === LOST ? lost
          : region === BACK ? !lost && s.devices.some((d) => everLost.has(d.id))
          : failedShown(s) || (lost && again > 0);
      assert.ok(so, `"${region}" is not so; ${where()}`);
    }
    // Once the visit is over, only its own words may come.
    if (over(l) && r.words) assert.equal(region, endShown(l), where());
  };

  const send = (e: Event): void => {
    const before = linkOf(l);
    const ended = endShown(l);
    l = step(l, e);
    if (linkOf(l) !== before) count(happened, linkOf(l));
    if (endShown(l) !== ended) count(happened, endShown(l));
    // The class runs again after "Class complete": its view is reached anew.
    if (ended !== null && endShown(l) === null) classes += 1;
    log.push(`${at} ${e.type === "message" ? e.msg.type : e.type}`);
    draw();
    if (over(l)) letGo();
  };
  const sense = (e: SensorEvent): void => {
    if (over(l)) return draw();
    const lost = (x: Sensors): string[] => x.devices.filter((d) => d.lost).map((d) => d.id);
    const failed = failedShown(s);
    const was = lost(s);
    if (reconnectFailed(s, e)) {
      again += 1;
      count(happened, FAILED);
    }
    s = sensorStep(s, e);
    for (const id of lost(s)) {
      everLost.add(id);
      if (!was.includes(id)) count(happened, LOST);
    }
    if (failedShown(s) && !failed) count(happened, FAILED);
    log.push(`${at} ${e.type}${"id" in e ? ` ${e.id}` : ""}`);
    draw();
  };
  /** As the page does when the visit is over: every sensor is let go. */
  const letGo = (): void => {
    s = NO_SENSORS;
    draw();
  };
  /** Away too long, or the class over: the next join starts a new visit. */
  const rejoin = (): void => {
    letGo();
    l = startLive();
    classes += 1;
    log.push(`${at} rejoin`);
    draw();
  };
  const message = (msg: Extract<Event, { type: "message" }>["msg"]): void => send({ type: "message", at, msg });
  const connect = (hostConnected: boolean): void => {
    send({ type: "connecting", at });
    message({ type: "welcome", hostConnected });
  };
  const sendState = (): void => {
    const number = 1 + Math.floor(rand() * 7);
    message({ type: "rider_state", state: { ...base, seq: ++seq, status: pick(["running", "running", "paused", "holding"] as const), now: { ...base.now, zone: { ...base.now.zone, number }, remainingMs: Math.floor(rand() * 600_000) } } });
  };

  draw();
  connect(rand() < 0.8);
  for (let k = 0; k < EVENTS; k += 1) {
    at += pick(seed % 2 ? [0, 50, 250, 250, 1000, 1000] : [50, 250, 1000, 1000, 3200, 4500, 11_000]);
    const open = l.conn === "open";
    const what = rand();
    const id = pick(IDS);
    if (l.gone) {
      if (what < 0.4) rejoin();
      else if (what < 0.7) letGo();
      else draw();
    } else if (what < 0.004 && open) message({ type: "ended", reason: rand() < 0.5 ? "dropped" : "host_ended" });
    else if (what < 0.008 && open) send({ type: "closed", code: 4401, at });
    else if (what < 0.012 && open) message({ type: "rider_state", state: { ...base, seq: ++seq, status: "ended" } });
    else if (what < 0.15 && open) sendState();
    else if (what < 0.25) draw();
    else if (what < 0.33 && open) message({ type: "host_status", connected: !l.hostIn });
    else if (what < 0.4 && open) send({ type: "closed", code: 1006, at });
    else if (what < 0.48 && !open) connect(rand() < 0.8);
    else if (what < 0.58) sense({ type: "connected", id, name: `HR ${Math.floor(rand() * 200)}`, gives: ["hr", "power"], at });
    else if (what < 0.72) sense({ type: "lost", id });
    else if (what < 0.77) sense({ type: "retry", id });
    else if (what < 0.82) sense({ type: "removed", id });
    else if (what < 0.86) sense({ type: "choosing" });
    else if (what < 0.9) sense({ type: "failed" });
    else sense({ type: "sample", id, measure: pick(["hr", "power", "cadence"] as const) as Measure, value: Math.floor(rand() * 250), at });
  }

  // Everything comes back and settles: looked at four times a second, a state every second.
  if (l.gone) rejoin();
  if (l.conn !== "open") connect(rand() < 0.5);
  for (let k = 0; k < 240; k += 1) {
    at += 250;
    draw();
  }

  const t = told as unknown as Told;
  if (!over(l)) assert.deepEqual([...t.lost].sort(), heardOf(s).lost.slice().sort(), `every loss told, every return told or the sensor removed; ${where()}`);
  assert.equal(t.link, linkOf(l), where());
  assert.equal(t.end, endShown(l), `the end told; ${where()}`);
  assert.equal(t.failed, !over(l) && failedShown(s), where());
  for (const w of [RECONNECTING, WAITING, LOST, FAILED, ...ENDS]) assert.ok((heard[w] ?? 0) <= (happened[w] ?? 0), `"${w}" said more often than it happened; ${where()}`);
  // Two sensors lost at once are one "lost", and each may come back by itself.
  assert.ok((heard[BACK] ?? 0) <= (happened[LOST] ?? 0), `back said more often than a sensor was lost; ${where()}`);
  assert.ok(!heard[BACK] || heard[LOST], `back without a loss; ${where()}`);
  for (const w of [JOINED, WAITING_PAGE, JOINING]) assert.ok((heard[w] ?? 0) <= classes, `"${w}" more than once a visit; ${where()}`);
}

describe("rider spoken: many orders of events", () => {
  it(`only fixed words, nothing twice, what is so is said (${SEEDS} seeds)`, () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) run(seed);
    for (const w of [RECONNECTING, WAITING, LOST, BACK, FAILED, JOINED, ...ENDS]) assert.ok(totals[w] > SEEDS / 20, `${w}: ${totals[w]}`);
  });
});
