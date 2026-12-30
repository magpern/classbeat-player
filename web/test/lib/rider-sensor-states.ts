// The states of the rider's own sensors on the rider page that the checks draw, each with its own words and
// rules: at the ordinary text size (rider-sensor-checks.test.ts) and at larger ones (rider-large-text.test.ts).
import assert from "node:assert/strict";
import { another, connect, press, rules as sharedRules, tick } from "./rider-sensor-stages.ts";
import { IN, NICK24, RUN, WORST, at, inClass, then, words } from "./rider-stages.ts";
import type { Stage, StateDef } from "./rider-stages.ts";
import { BIKE, IPHONE_UA, STRAP, bikeBytes, cancel, drop, hrBytes, notify, refuse } from "./sensor-fake.ts";
import type { FakeDevice } from "./sensor-fake.ts";

const HR = 0x2a37;
const BIKE_DATA = 0x2ad2;
// Readings no other part of the page shows, so a stored copy would be seen.
const BPM = 163;
const WATTS = 227;
const RPM = 91;

const WIDE: FakeDevice = { id: "wide", name: "W".repeat(32), services: [0x1826] };
const GARMIN: FakeDevice = { id: "garmin", name: "Garmin HRM-Pro 0042", services: [0x180d] };

/** A second strap: what it gives is not used, and its name is one word that has no room beside its key upright. */
const SPARE: FakeDevice = { id: "spare", name: "HeartRateMonitorPro7", services: [0x180d] };

const heart = (d: FakeDevice, bpm = BPM): Stage => async (f) => notify(f.page, d.id, HR, hrBytes(bpm));
const ride = (d: FakeDevice, watts = WATTS, rpm = RPM): Stage => async (f) => notify(f.page, d.id, BIKE_DATA, bikeBytes(watts, rpm));

const NEEDS_HRMAX = "Add your max heart rate in My numbers to see the gauge.";
/** One stage on a screen held upright, another on one held sideways. */
const upright = (up: Stage, sideways: Stage): Stage => async (f) => {
  const { width, height } = f.page.viewportSize()!;
  await (width < height ? up : sideways)(f);
};
/** The rules every shot keeps (sensors.md, "Never"; ADR 0012; rules 4 and 6). */
const rules: Stage = sharedRules([BPM, WATTS, RPM]);
const state = (open: StateDef["open"], ...stages: Stage[]): StateDef => ({ open, stage: then(...stages, rules) });
const sheet = (open: StateDef["open"], ...stages: Stage[]): StateDef => ({ ...state(open, ...stages), form: true, sheet: true });
/**
 * Sets the class up with the screen turned, then turns it back to the shot's size: the next rows give
 * way again for the height the readings now have (sensors.md, "Fitting"). They give way exactly as far
 * as they must: one step less spills over, and the step they are at does not (or it is the last).
 */
const turned = (...stages: Stage[]): Stage => async (f) => {
  const size = f.page.viewportSize()!;
  await f.page.setViewportSize({ width: size.height, height: size.width });
  await then(...stages)(f);
  // The browser sends resize at its next frame; a listener added after the page's own one says it has.
  await f.page.evaluate(() => addEventListener("resize", () => document.documentElement.setAttribute("data-turned", ""), { once: true }));
  await f.page.setViewportSize(size);
  await f.page.waitForFunction(() => document.documentElement.hasAttribute("data-turned"), null, { polling: 50, timeout: 10_000 });
  await f.page.evaluate(() => document.documentElement.removeAttribute("data-turned"));
  const r = await f.page.evaluate(() => {
    const [root, effort, coming] = ["main.run", ".effort", ".coming"].map((s) => document.querySelector<HTMLElement>(s)!);
    const steps = [[], ["fit-L2", "fit-P2"], ["fit-L2", "fit-P2", "fit-L1", "fit-P1"]];
    const over = (): boolean => root.scrollHeight > root.clientHeight || effort.scrollHeight > effort.clientHeight;
    const set = (k: number): void => {
      coming.classList.remove(...steps[2]);
      coming.classList.add(...steps[k]);
    };
    const now = [...coming.classList].filter((c) => c.startsWith("fit-")).length / 2;
    const fits = now === 2 || !over();
    let less = true;
    if (now > 0) {
      set(now - 1);
      less = over();
      set(now);
    }
    return { now, fits, less };
  });
  assert.ok(r.fits, `the readings spill over at step ${r.now} after the turn`);
  assert.ok(r.less, `the next rows gave way to step ${r.now} with room for one step less after the turn`);
};

/** The strap and the bike, both heard, before what happens to them. */
const BOTH: Stage = then(inClass(RUN), connect(STRAP), another(BIKE), heart(STRAP), ride(BIKE), tick());
const lose = (...lost: FakeDevice[]): Stage => then(...lost.map((d): Stage => async (f) => drop(f.page, d.id)), tick(), (f) => at(f, "[data-action=reconnect_sensor]"));
/** A third sensor asked for from the sheet, and the class view again. */
const oneMore: Stage = then(press("sensors"), press("sensors_add"));

const SHEET_WORDS = ["Sensors", "Readings stay on this phone. Nothing is sent, saved or compared.", "Connect another sensor", "Done"];

export const SENSOR_STATES: Readonly<Record<string, StateDef>> = {
  // The class view (all sizes).
  "sensors-idle": state(IN, inClass(RUN), words(["Connect a sensor", "220–235", "157–170", "My numbers"], ["Choosing…", "Sensors"])),
  "sensors-choosing": state(IN, inClass(RUN), press("sensors"), words(["Choose your sensor", "Pick it in your browser’s list.", "Choosing…"])),
  "sensors-heart": state(IN, inClass(RUN), connect(STRAP), heart(STRAP), tick(), (f) => at(f, ".sens .rd"), words([String(BPM), "157–170", "bpm", "220–235", "Sensors"], ["Connect a sensor", "rpm"])),
  "sensors-both": state(IN, inClass(RUN), connect(STRAP), another(BIKE), heart(STRAP), ride(BIKE), tick(), words([String(BPM), String(WATTS), String(RPM), "Cadence", "rpm", "220–235", "157–170"])),
  "sensors-no-numbers": state(IN, inClass(RUN, false), connect(STRAP), heart(STRAP), tick(), words([String(BPM)]), upright(words([NEEDS_HRMAX]), words([], [NEEDS_HRMAX]))),
  // Both, and no numbers: the line about them is advice, and may be left out (rider.md, "Fitting steps").
  "sensors-both-no-numbers": state(IN, inClass(RUN, false), connect(STRAP), another(BIKE), heart(STRAP), ride(BIKE), tick(), words([String(BPM), String(WATTS), String(RPM), "Sensors"])),
  "sensors-worst-no-numbers": state(IN, inClass(WORST, false, NICK24), connect(GARMIN), another(WIDE), heart(GARMIN, 230), ride(WIDE, 1999, 199), tick(), words(["230", "1999", "199", "Standing"])),
  "sensors-missing": state(IN, inClass(RUN), connect(STRAP), tick(3500), words(["No heart rate from your strap."], [String(BPM)])),
  // The bike gives readings and the strap none: all the rows, and the line about the strap under them (issue #1376).
  "sensors-silent-strap": state(IN, inClass(RUN), connect(STRAP), another(BIKE), tick(3500), ride(BIKE), tick(), words(["–", String(WATTS), String(RPM), "Sensors"], [String(BPM)])),
  "sensors-worst-silent-strap": state(IN, inClass(WORST, true, NICK24), connect(GARMIN), another(WIDE), tick(3500), ride(WIDE, 1999, 199), tick(), words(["–", "1999", "199", "Standing"])),
  "sensors-lost": state(IN, inClass(RUN), connect(STRAP), heart(STRAP), tick(), async (f) => drop(f.page, STRAP.id), tick(), (f) => at(f, "[data-action=reconnect_sensor]"), words(["Sensor lost", `${STRAP.name}. Wake it, then press Reconnect.`, "Reconnect"])),
  // Two sensors, and a plate over their readings (rider.md, "Fitting text").
  "sensors-both-lost-strap": state(IN, BOTH, lose(STRAP), words(["Sensor lost", "–", String(WATTS), String(RPM), "Reconnect"], [String(BPM)])),
  "sensors-both-lost-bike": state(IN, BOTH, lose(BIKE), words(["Sensor lost", "–", String(BPM), "Reconnect"], [String(WATTS), String(RPM)])),
  "sensors-both-lost": state(IN, BOTH, lose(STRAP, BIKE), words(["Sensor lost", "–", "Reconnect"], [String(BPM), String(WATTS), String(RPM)])),
  // The strap gives the heart rate, so no dash says that the second one is lost: the plate's detail does.
  "sensors-second-lost": state(IN, BOTH, another(GARMIN), lose(GARMIN), words(["Sensor lost", `${GARMIN.name}. Wake it, then press Reconnect.`, String(BPM), String(WATTS), String(RPM), "Reconnect"])),
  "sensors-both-choosing": state(IN, BOTH, oneMore, words(["Choose your sensor", String(BPM), String(WATTS), String(RPM), "Choosing…"])),
  "sensors-both-failed": state(IN, BOTH, oneMore, async (f) => refuse(f.page), tick(), words(["Could not connect", String(BPM), String(WATTS), String(RPM), "Sensors"])),
  "sensors-worst-lost": state(IN, inClass(WORST, true, NICK24), connect(GARMIN), another(WIDE), heart(GARMIN, 230), ride(WIDE, 1999, 199), tick(), lose(GARMIN), words(["Sensor lost", "1999", "199", "–", "Standing"])),
  "sensors-failed": state(IN, inClass(RUN), press("sensors"), async (f) => refuse(f.page), tick(), words(["Could not connect", "Check that Bluetooth is on and the sensor is awake.", "Connect a sensor"])),
  "sensors-closed": state(IN, inClass(RUN), press("sensors"), async (f) => cancel(f.page), tick(), words(["Connect a sensor"], ["Choose your sensor", "Could not connect"])),
  "sensors-worst": state(IN, inClass(WORST, true, NICK24), connect(GARMIN), another(WIDE), heart(GARMIN, 230), ride(WIDE, 1999, 199), tick(), words(["230", "1999", "199", "Standing"])),
  // The same, set up with the screen turned and then turned back.
  "sensors-worst-turned": state(IN, turned(inClass(WORST, true, NICK24), connect(GARMIN), another(WIDE), heart(GARMIN, 230), ride(WIDE, 1999, 199), tick()), words(["230", "1999", "199", "Standing"])),
  // The sheets (both ways up).
  "sensors-sheet": sheet(IN, inClass(RUN), connect(STRAP), another(BIKE), press("sensors"), words([...SHEET_WORDS, STRAP.name, "Heart rate, connected", BIKE.name, "Power and cadence, connected", "Disconnect"])),
  "sensors-sheet-lost": sheet(IN, inClass(RUN), connect(STRAP), another(BIKE), press("sensors"), async (f) => drop(f.page, BIKE.id), tick(), (f) => at(f, "[data-action=reconnect_sensor]"), words([...SHEET_WORDS, "Power and cadence, lost", "Reconnect", "Heart rate, connected"])),
  "sensors-sheet-not-used": sheet(IN, inClass(RUN), connect(STRAP), another(SPARE), press("sensors"), words([...SHEET_WORDS, "Heart rate, connected", SPARE.name, "Heart rate, connected, not used"])),
  "sensors-unsupported": sheet({ ...IN, sensors: "none" }, inClass(RUN), words(["Connect a sensor"]), press("sensors"), words(["This browser cannot connect to a sensor", "Open this page in Chrome on an Android phone.", "Done"], ["Bluefy"])),
  "sensors-unsupported-iphone": sheet({ ...IN, sensors: "none", userAgent: IPHONE_UA }, inClass(RUN), press("sensors"), words(["This browser cannot connect to a sensor", "On an iPhone this page gives the targets and the timing.", "Sensor readings are not available in the current iPhone build.", "Done"], ["Chrome", "Bluefy", "Player app"])),
  "sensors-worst-sheet": sheet(IN, inClass(WORST, true, NICK24), connect(GARMIN), another(WIDE), press("sensors"), async (f) => drop(f.page, WIDE.id), tick(), words([...SHEET_WORDS, WIDE.name, GARMIN.name, "Power and cadence, lost", "Heart rate, connected"])),
};
