// What the rider page tells a screen reader (src/rider/core/spoken.ts; docs/design/rider.md, "What
// a screen reader is told"), on the real session, view and sensors: the table.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { leastMs } from "../../src/announce/queue.ts";
import { NO_NUMBERS } from "../../src/rider/core/effort-calc.ts";
import { forgottenForm, initialForm, submit, typed } from "../../src/rider/core/join.ts";
import type { Form } from "../../src/rider/core/join.ts";
import { startLive, step } from "../../src/rider/core/session.ts";
import type { Event, Live } from "../../src/rider/core/session.ts";
import { END_WORDS, JOINING, NO_SENSORS_HEARD, SENSOR_BACK, WAITING_SETTLES_MS, heardOf, opened, reconnectFailed, screenOf, tell } from "../../src/rider/core/spoken.ts";
import type { Page, Told } from "../../src/rider/core/spoken.ts";
import { liveView } from "../../src/rider/core/view.ts";
import type { RiderState } from "../../src/rider/core/wire.ts";
import { NO_SENSORS, step as sensorStep } from "../../src/sensors/core/readings.ts";
import type { SensorEvent, Sensors } from "../../src/sensors/core/readings.ts";
import { examples } from "../lib/live-examples.ts";

const RUNNING = examples("rider-state", "valid").map((e) => e.value as RiderState).find((s) => s.status === "running") as RiderState;

/** The page as it goes on: each call looks at it 100 ms later, or as long after as given. */
function page(start: Partial<Page> = {}) {
  let p: Page = { at: 0, view: null, form: null, refused: null, presses: 0, sensors: NO_SENSORS_HEARD, ...start };
  let told: Told = opened(screenOf(p));
  let live: Live = startLive();
  let sensors: Sensors = NO_SENSORS;
  let again = 0;
  const said: string[] = [];
  const look = (change: Partial<Page> = {}, after = 100): string | null => {
    p = { ...p, ...change, at: p.at + after };
    const r = tell(told, screenOf(p));
    told = r.told;
    if (r.words) said.push(r.words);
    return r.words;
  };
  const view = (): Page["view"] => liveView(live, p.at, "Anna", NO_NUMBERS);
  return {
    /** An event of the session and one of the sensors, seen at the same look. */
    both(e: Event, s: SensorEvent): void {
      live = step(live, e);
      sensors = sensorStep(sensors, s);
      look({ view: view(), sensors: heardOf(sensors) });
    },
    said,
    look,
    view,
    wait: (): string | null => look({ view: p.view && view() }, 5000),
    send(e: Event, after = 100): string | null {
      live = step(live, e);
      return look({ view: view(), form: null }, after);
    },
    sensor(e: SensorEvent, after = 100): string | null {
      if (reconnectFailed(sensors, e)) again += 1;
      sensors = sensorStep(sensors, e);
      return look({ sensors: heardOf(sensors, again) }, after);
    },
  };
}
type Rider = ReturnType<typeof page>;

const welcome = (hostConnected = true): Event => ({ type: "message", at: 0, msg: { type: "welcome", hostConnected } });
const state = (change: Partial<RiderState> = {}): Event => ({ type: "message", at: 0, msg: { type: "rider_state", state: { ...RUNNING, ...change } } });
const host = (connected: boolean): Event => ({ type: "message", at: 0, msg: { type: "host_status", connected } });
const closed: Event = { type: "closed", at: 0, code: 1006 };
const connected = (id: string): SensorEvent => ({ type: "connected", id, name: `Polar H10 ${id}`, gives: ["hr"], at: 0 });

/** A rider in the class, all said that was to be said. */
function riding(): Rider {
  const r = page();
  r.send(welcome());
  r.send(state());
  r.wait();
  r.said.length = 0;
  return r;
}

describe("rider spoken: the class", () => {
  it("says nothing for the state the page opens on", () => {
    const sensors = heardOf(sensorStep(sensorStep(NO_SENSORS, connected("a")), { type: "lost", id: "a" }));
    const form = { ...initialForm("KXPD-RMTB", true, null), plate: "away" as const };
    const r = page({ form, sensors });
    assert.equal(r.look(), null);
    assert.equal(r.look({}, 20_000), null);
  });

  it("says Reconnecting once, and again when it happens again", () => {
    const r = riding();
    assert.equal(r.send(closed), "Reconnecting");
    for (let k = 0; k < 20; k += 1) assert.ok(!r.wait(), "not again while it lasts");
    r.send(welcome());
    r.wait();
    assert.equal(r.send(closed), "Reconnecting");
  });

  it("says that the instructor is away, once", () => {
    const r = riding();
    assert.equal(r.send(host(false), 5000), "Waiting for the instructor");
    assert.equal(r.send(host(false)), null);
    assert.equal(r.send(host(true), 5000), "", "gone: the region is emptied, and nothing is said");
  });

  it("says nothing for a new interval, zone or cue", () => {
    const r = riding();
    for (let n = 1; n <= 7; n += 1) assert.ok(!r.send(state({ seq: RUNNING.seq + n, now: { ...RUNNING.now, zone: { ...RUNNING.now.zone, number: n }, remainingMs: n * 1000 } }), 5000), "a region emptied at most");
  });

  it("does not say what changed back before it could be said", () => {
    const r = riding();
    r.sensor(connected("a"));
    assert.equal(r.sensor({ type: "lost", id: "a" }), "Sensor lost");
    r.send(closed);
    r.send(welcome());
    r.wait();
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost"]);
  });

  const WAITING_PAGE = "Joined as Anna. Waiting for the instructor";

  it("on the waiting page says who joined and that the instructor is awaited, once, and Reconnecting", () => {
    const r = page();
    assert.equal(r.send(welcome(false)), null, "not before the page has stood");
    assert.equal(r.look({ view: r.view() }, WAITING_SETTLES_MS), WAITING_PAGE);
    r.wait();
    assert.equal(r.send(closed), "Reconnecting");
    r.wait();
    r.send(welcome(false));
    r.wait();
    r.wait();
    assert.deepEqual(r.said, [WAITING_PAGE, "Reconnecting"]);
    r.send(state(), 5000);
    r.wait();
    assert.equal(r.said.length, 2, "not told as joined a second time");
  });

  it("says who joined after joining, when the class follows at once", () => {
    const r = page();
    r.look({ form: { ...initialForm("KXPD-RMTB", true, null), busy: true }, presses: 1 });
    r.send(welcome());
    r.send(state(), 20);
    r.wait();
    r.wait();
    assert.deepEqual(r.said, [JOINING, "Joined as Anna"]);
  });
});

describe("rider spoken: the pages that end a visit", () => {
  const busy = (): Rider => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor({ type: "choosing" });
    r.sensor({ type: "failed" }, 5000);
    r.sensor({ type: "lost", id: "a" }, 5000);
    r.wait();
    r.said.length = 0;
    return r;
  };
  const ends: readonly [string, Event, string][] = [
    ["removed", { type: "message", at: 0, msg: { v: 1, type: "ended", reason: "dropped" } } as Event, END_WORDS.removed],
    ["ended", { type: "message", at: 0, msg: { v: 1, type: "ended", reason: "host_ended" } } as Event, END_WORDS.ended],
    ["complete", state({ seq: RUNNING.seq + 9, status: "ended" }), END_WORDS.complete],
  ];
  for (const [name, event, words] of ends) {
    it(`${name}: says its own words once and nothing of the sensors or fields after`, () => {
      const r = busy();
      r.look({ form: { ...initialForm("KXPD-RMTB", true, null), errors: { ftp: "A number from 50 to 600." } }, presses: 3 }, 0);
      r.said.length = 0;
      assert.equal(r.send(event, 5000), words);
      // The panel lets every sensor go: nothing that was kept back is heard.
      r.sensor({ type: "removed", id: "a" }, 5000);
      for (let k = 0; k < 4; k += 1) r.wait();
      assert.deepEqual(r.said, [words]);
    });
  }

  it("says Could not join and No connection as they are reached, and again the next time", () => {
    for (const kind of ["not_joined", "no_connection"] as const) {
      const r = page({ form: initialForm("KXPD-RMTB", true, null) });
      assert.equal(r.look({ refused: kind, form: null }), END_WORDS[kind]);
      assert.equal(r.look({}, 20_000), "");
      r.look({ refused: null, form: initialForm("KXPD-RMTB", true, null) }, 5000);
      assert.equal(r.look({ refused: kind, form: null }, 5000), END_WORDS[kind]);
    }
  });

  it("says nothing of a page that opens so", () => {
    const r = page({ refused: "not_joined" });
    assert.equal(r.look(), null);
    const done = page({ view: { kind: "removed" } });
    assert.equal(done.look({}, 20_000), null);
  });
});

describe("rider spoken: the sensors", () => {
  it("says only that one was lost or is back, with no name and no reading", () => {
    const r = riding();
    assert.equal(r.sensor(connected("12345")), null);
    assert.equal(r.sensor({ type: "sample", id: "12345", measure: "hr", value: 172, at: 0 }), null);
    assert.equal(r.sensor({ type: "lost", id: "12345" }), "Sensor lost");
    assert.equal(r.sensor({ type: "retry", id: "12345" }, 5000), null);
    assert.equal(r.sensor(connected("12345"), 5000), SENSOR_BACK);
    assert.equal(r.sensor({ type: "lost", id: "12345" }, 5000), "Sensor lost", "again when it happens again");
  });

  it("says a second loss, and not a removed sensor as back", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor(connected("b"));
    r.sensor({ type: "lost", id: "a" });
    assert.equal(r.sensor({ type: "lost", id: "b" }, 5000), "Sensor lost");
    r.sensor({ type: "removed", id: "a" }, 5000);
    r.sensor({ type: "removed", id: "b" }, 5000);
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost", "Sensor lost"]);
  });

  it("says back only when no sensor is lost any more, and a further loss again", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor(connected("b"));
    r.sensor({ type: "lost", id: "a" });
    r.sensor({ type: "lost", id: "b" }, 5000);
    r.sensor(connected("a"), 5000);
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost", "Sensor lost"], "one is still lost");
    r.sensor({ type: "lost", id: "a" }, 5000);
    r.sensor(connected("a"), 5000);
    r.sensor(connected("b"), 5000);
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost", "Sensor lost", "Sensor lost", SENSOR_BACK]);
  });

  it("says Could not connect for a Reconnect that fails, each time", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor({ type: "lost", id: "a" });
    for (let k = 0; k < 2; k += 1) {
      r.sensor({ type: "retry", id: "a" }, 5000);
      r.sensor({ type: "lost", id: "a" }, 5000);
    }
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost", "Could not connect", "Could not connect"]);
  });

  it("says one failed Reconnect once, though the browser reports it twice", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor({ type: "lost", id: "a" });
    r.sensor({ type: "retry", id: "a" }, 5000);
    // The link the page closes says so, and the reading that did not start says so again.
    r.sensor({ type: "lost", id: "a" }, 5000);
    r.sensor({ type: "lost", id: "a" }, 2000);
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost", "Could not connect"]);
  });

  it("says one press of Reconnect that fails for two lost sensors once", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor(connected("b"));
    r.sensor({ type: "lost", id: "a" });
    r.sensor({ type: "lost", id: "b" });
    r.wait();
    r.sensor({ type: "retry", id: "a" }, 5000);
    r.sensor({ type: "retry", id: "b" }, 0);
    r.sensor({ type: "lost", id: "a" }, 100);
    r.sensor({ type: "lost", id: "b" }, 5000);
    r.wait();
    assert.equal(r.said.filter((w) => w === "Could not connect").length, 1, JSON.stringify(r.said));
  });

  it("does not say a failed first try while a sensor is lost: the plate shows the loss", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.sensor({ type: "lost", id: "a" });
    r.sensor({ type: "choosing" }, 5000);
    r.sensor({ type: "failed" }, 5000);
    r.wait();
    assert.deepEqual(r.said, ["Sensor lost"]);
  });

  it("says that a sensor could not be connected, without the reason", () => {
    const r = riding();
    r.sensor({ type: "choosing" });
    assert.equal(r.sensor({ type: "failed" }), "Could not connect");
  });

  it("says the class before the sensors, when both come at once", () => {
    const r = riding();
    r.sensor(connected("a"));
    r.both(closed, { type: "lost", id: "a" });
    r.wait();
    assert.deepEqual(r.said, ["Reconnecting", "Sensor lost"]);
  });
});

describe("rider spoken: the form", () => {
  const join = (f: Form, r: Rider, presses: number): Form => {
    const next = submit(f).form;
    r.look({ form: next, presses }, 5000);
    return next;
  };

  it("says the errors of a press once, and again at the next press; typing says nothing", () => {
    const form = initialForm("KXPD-RMTB", true, null);
    const r = page({ form });
    let f = join(form, r, 1);
    assert.deepEqual(r.said, ["Type a nickname, 1 to 24 characters."]);
    f = typed(f, "ftp", "1");
    r.look({ form: f }, 5000);
    r.look({ form: forgottenForm(f) }, 5000);
    f = join(f, r, 2);
    assert.equal(r.said.length, 2);
    r.look({ form: typed(f, "nickname", "A") }, 5000);
    assert.equal(r.said.length, 2);
  });

  it("says Getting you into the class, then the plate, with no full stop twice", () => {
    const form = typed(initialForm("KXPD-RMTB", true, null), "nickname", "Anna");
    const r = page({ form });
    const busy = submit(form).form;
    assert.equal(r.look({ form: busy, presses: 1 }), JOINING);
    assert.equal(r.look({ form: { ...form, plate: "too_many" } }, 5000), "Too many tries. Wait a minute and try again.");
  });

  it("gives each words their time", () => {
    const r = riding();
    r.send(closed);
    r.sensor(connected("a"), 0);
    r.sensor({ type: "lost", id: "a" }, 0);
    assert.deepEqual(r.said, ["Reconnecting"]);
    assert.equal(r.look({}, leastMs("Reconnecting") - 1), null);
    assert.equal(r.look({}, 1), "Sensor lost");
  });
});
