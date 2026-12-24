// The rider's own sensors on the rider page (docs/design/sensors.md, ADR 0012): it holds the source
// the entry point gave, the sensors' state, the readings as shown and which sheet is open. Readings
// live only here, in memory: nothing stores them and nothing sends them (rules 4 and 6). The sensor
// is only ever connected on a press, never again by itself.
import { deviceWords, MEASURES, measureNow, NO_SENSORS, step } from "../sensors/core/readings.ts";
import type { Measure, Sensors } from "../sensors/core/readings.ts";
import { RUN_MEASURES, runNow } from "../sensors/core/run-readings.ts";
import type { RunMeasure } from "../sensors/core/running.ts";
import { isIphone } from "../sensors/core/platform.ts";
import type { SensorSource } from "../sensors/source.ts";
import type { Effort } from "./core/effort-calc.ts";
import { heardOf, reconnectFailed } from "./core/spoken.ts";
import type { Heard } from "./core/spoken.ts";
import { sensorView, stepShown } from "./core/sensor-view.ts";
import type { RunShown, SensorView, Shown } from "./core/sensor-view.ts";
import { PressGuard } from "./press-guard.ts";
import { browserWords, redrawSensors, sensorsSheet, unsupportedSheet } from "./render/sensors.ts";
import type { SheetHandlers, UnsupportedWords } from "./render/sensors.ts";

type SensorSheet = "none" | "sensors" | "unsupported";

export class SensorPanel {
  private s: Sensors = NO_SENSORS;
  /** Reconnects that failed, for what is heard of them. */
  private again = 0;
  private shown = new Map<Measure, { readonly value: number | null; readonly at: number }>();
  private runShown = new Map<RunMeasure, { readonly value: number | null; readonly at: number }>();
  private open: SensorSheet = "none";
  private readonly unlisten: () => void;
  /** Here, as the sensors change the words of keys on every page that has a panel. */
  private readonly guard = new PressGuard(document);
  private readonly source: SensorSource;
  private readonly changed: () => void;
  private readonly unsupported: UnsupportedWords;

  /** `unsupported`: what the sheet says where the source cannot connect; the browser page's words unless told otherwise. */
  constructor(source: SensorSource, changed: () => void, unsupported: UnsupportedWords = browserWords(isIphone(navigator))) {
    this.source = source;
    this.changed = changed;
    this.unsupported = unsupported;
    this.unlisten = source.listen((e) => {
      if (reconnectFailed(this.s, e)) this.again += 1;
      this.s = step(this.s, e);
      this.changed();
    });
  }

  /** The second key of the foot row. */
  press(): void {
    if (!this.source.supported) return this.show("unsupported");
    if (this.s.choosing) return;
    if (this.s.devices.some((d) => d.lost)) {
      for (const d of this.s.devices.filter((x) => x.lost)) this.source.reconnect(d.id);
      return;
    }
    if (this.s.devices.length) return this.show("sensors");
    this.source.connect();
  }

  /** What the class view shows: the readings stepped once a second, a dash at once. */
  view(effort: Effort | null): SensorView {
    const now = this.source.now();
    const shown: Partial<Record<Measure, number | null>> = {};
    for (const m of MEASURES) {
      const v = measureNow(this.s, m, now).value;
      const next = stepShown(this.shown.get(m), v, now);
      this.shown.set(m, next);
      shown[m] = next.value;
    }
    const runs: Partial<Record<RunMeasure, number | null>> = {};
    for (const m of RUN_MEASURES) {
      const next = stepShown(this.runShown.get(m), runNow(this.s, m, now).value, now);
      this.runShown.set(m, next);
      runs[m] = next.value;
    }
    return sensorView(effort, this.s, shown as Shown, now, this.source.supported, this.source.failDetail, runs as RunShown);
  }

  /** What there is to hear of the sensors (core/spoken.ts). */
  heard(): Heard {
    return heardOf(this.s, this.again);
  }

  /** The devices' sheet is open and its last sensor was removed: the next drawing closes it. */
  emptied(): boolean {
    return this.open === "sensors" && this.s.devices.length === 0;
  }

  /**
   * The open sheet: a key that changes when what it shows changes, its page, and, for the devices', the
   * way to change the one `host` shows in place (false if it shows none). Null: none open.
   */
  sheet(): { readonly key: string; readonly build: () => HTMLElement; readonly redraw?: (host: HTMLElement) => boolean } | null {
    if (this.open === "unsupported") return { key: "sensors:unsupported", build: () => unsupportedSheet(this.unsupported, () => this.show("none")) };
    if (this.open !== "sensors") return null;
    if (this.emptied()) {
      this.open = "none";
      return null;
    }
    const rows = this.s.devices.map((d) => ({ id: d.id, name: d.name, words: deviceWords(this.s, d), lost: d.lost }));
    const presses: SheetHandlers = {
      device: (id) => this.devicePressed(id),
      add: () => {
        this.show("none");
        this.source.connect();
      },
      done: () => this.show("none"),
    };
    return { key: `sensors:${JSON.stringify(rows)}`, build: () => sensorsSheet(rows, presses), redraw: (host) => redrawSensors(host, rows, presses) };
  }

  /** By the device's state when it is pressed: a page that keeps the key keeps its first listener. */
  private devicePressed(id: string): void {
    const d = this.s.devices.find((x) => x.id === id);
    if (d?.lost) this.source.reconnect(id);
    else if (d) this.source.disconnect(id);
  }

  /** Closes a sheet; true if one was open (the native back key). */
  close(): boolean {
    if (this.open === "none") return false;
    this.show("none");
    return true;
  }

  /** The class ended or the rider left: every sensor is let go, and nothing reconnects. */
  stop(): void {
    this.open = "none";
    this.source.disconnectAll();
    // A connection that could not be made is forgotten with the sensors.
    this.s = NO_SENSORS;
  }

  /** The page is gone for good. */
  dispose(): void {
    this.stop();
    this.unlisten();
    this.guard.dispose();
  }

  private show(sheet: SensorSheet): void {
    this.open = sheet;
    this.changed();
  }
}
