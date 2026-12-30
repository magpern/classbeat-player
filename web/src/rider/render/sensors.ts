// The rider's sensor readings on screen (docs/design/sensors.md, part 1): the effort block with each
// measure's plan, gauge and reading, the plate, the line, and the two sheets. Text is only ever set
// with textContent, positions only through the style object (no markup, no style strings). A
// reading is white or grey, never a colour; only the planned band takes the zone's hue (rule 7).
import { zoneClass } from "../../design/zones.ts";
import { el } from "../../room/dom.ts";
import type { MeasureRow, Reading, RunRow, SensorBlock } from "../core/sensor-view.ts";
import { focusText } from "../focus.ts";
import { h1, pageKey, para, rename, rewrite } from "./parts.ts";
import type { PageAction } from "./parts.ts";
import { page } from "./form.ts";

export const SHEET_NOTE = "Readings stay on this phone. Nothing is sent, saved or compared.";
export const UNSUPPORTED = {
  head: "This browser cannot connect to a sensor",
  android: "Open this page in Chrome on an Android phone.",
  // ADR 0012 section 5, amended owner 2026-11-29, #997: the iOS rider source is unavailableSource(), so this does not send riders to the app for sensors.
  iphone: "On an iPhone this page gives the targets and the timing. Sensor readings are not available in the current iPhone build.",
} as const;

/** The sheet of a page that cannot connect to a sensor: its heading, and the line under it where there is one. */
export interface UnsupportedWords {
  readonly head: string;
  readonly line: string | null;
}

/** The browser page's words. The phone apps hand in their own (app-rider-join.md, "The sensor sheet in the apps"). */
export const browserWords = (iphone: boolean): UnsupportedWords => ({ head: UNSUPPORTED.head, line: iphone ? UNSUPPORTED.iphone : UNSUPPORTED.android });

const label = (text: string, cls: string, lines = 1): HTMLElement => el("span", { class: cls, tier: "label", lines, text });

function gaugeOf(r: Reading, zone: number | null): HTMLElement | null {
  if (r.gauge === "solo") return null;
  if (r.gauge === "none") return el("div", { class: "gauge none" });
  const g = r.gauge;
  const band = el("i", { class: "band", style: { left: `${g.bandLeft}%`, width: `${g.bandWidth}%` } });
  const mark = g.tick === null ? [] : [el("i", { class: "mark", style: { left: `${g.tick}%` } })];
  const box = el("div", { class: `gauge ${zoneClass(zone ?? 1)}` }, [band, ...mark]);
  box.setAttribute("role", "meter");
  box.setAttribute("aria-label", r.aria);
  box.setAttribute("aria-valuemin", "0");
  box.setAttribute("aria-valuemax", "100");
  if (g.tick !== null) box.setAttribute("aria-valuenow", String(g.tick));
  return box;
}

function measure(m: MeasureRow, zone: number | null): HTMLElement {
  const plan = m.plan
    ? [el("span", { class: "n", tier: "value", text: m.plan.value }), ...(m.plan.unit ? [el("span", { class: "u", tier: "minor", text: m.plan.unit })] : [])]
    : [];
  const parts: Node[] = [label(m.label, "lbl"), el("div", { class: "ev" }, plan)];
  const r = m.read;
  if (r) {
    const g = gaugeOf(r, zone);
    if (g) parts.push(g);
    const cls = ["rd", r.value === null && "none", r.gauge === "solo" && "solo"].filter(Boolean).join(" ");
    parts.push(el("div", { class: cls }, [el("span", { class: "n", tier: "read", text: r.value === null ? "–" : String(r.value) }), el("span", { class: "u", tier: "minor", text: r.unit })]));
  }
  // `beats`: "bpm" has a tail, which keeps clear of a gauge under it (sensors.css).
  return el("div", { class: ["m", r?.lost && "lost", r?.unit === "bpm" && "beats"].filter(Boolean).join(" ") }, parts);
}

/** A treadmill or foot-pod reading: the label, then the number and its unit on one line; white or grey, no gauge, never a colour. */
function runRow(r: RunRow): HTMLElement {
  const none = r.text === "–";
  const rd = el("div", { class: `rd line${none ? " none" : ""}` }, [el("span", { class: "n", tier: "read", text: r.text }), el("span", { class: "u", tier: "minor", text: r.unit })]);
  rd.setAttribute("aria-label", r.aria);
  return el("div", { class: "m" }, [label(r.label, "lbl"), rd]);
}

/** The effort block with the readings, in the effort's place. `quiet`: as `plate`'s. */
export function renderSensorBlock(b: SensorBlock, zone: number | null, quiet = false): HTMLElement {
  const parts: Node[] = [...b.rows.map((m) => measure(m, zone)), ...b.runs.map(runRow)];
  if (b.plate) {
    const p = el("div", { class: "splate" }, [el("span", { class: "h", tier: "minor", lines: 1, text: b.plate.head }), ...(b.plate.detail ? [label(b.plate.detail, b.plate.last ? "dt last" : "dt", 3)] : [])]);
    if (!quiet) p.setAttribute("role", "alert");
    parts.push(p);
  } else if (b.hint) {
    parts.push(label(b.hint, b.advice ? "hint advice" : "hint", 3));
  }
  return el("section", { class: "effort sens" }, parts);
}

export interface SheetRow {
  readonly id: string;
  readonly name: string;
  readonly words: string;
  readonly lost: boolean;
}

export interface SheetHandlers {
  /** A device's own key: Disconnect, or Reconnect while it is lost. */
  device(id: string): void;
  add(): void;
  done(): void;
}

const rowId = (d: SheetRow): string => `rider-device-${d.id}`;
const keyWords = (d: SheetRow): [PageAction, string] => (d.lost ? ["reconnect_sensor", "Reconnect"] : ["disconnect_sensor", "Disconnect"]);

function deviceRow(d: SheetRow, h: SheetHandlers): HTMLElement {
  const key = pageKey(...keyWords(d), { full: false }, () => h.device(d.id));
  key.id = `rider-sensor-${d.id}`;
  const row = el("div", { class: d.lost ? "dev lost" : "dev" }, [
    el("div", { class: "who" }, [el("span", { tier: "minor", lines: 2, clamp: 2, text: d.name }), label(d.words, "st", 3)]),
    key,
  ]);
  row.id = rowId(d);
  return row;
}

function changeRow(row: Element, d: SheetRow): void {
  row.classList.toggle("lost", d.lost);
  rewrite(row.querySelector(".who span"), d.name);
  rewrite(row.querySelector(".st"), d.words);
  const key = row.querySelector("button");
  if (key) rename(key, ...keyWords(d));
}

/**
 * Changes the devices of the sheet that `host` shows, in place: each keeps its row and key. False if
 * it shows none. A row that is moved loses the focus, so the one that has it stays and the others go
 * around it. If it is gone, the heading has the focus.
 */
export function redrawSensors(host: HTMLElement, rows: readonly SheetRow[], h: SheetHandlers): boolean {
  const list = host.querySelector(".devs");
  if (!list) return false;
  const old = [...list.children];
  const held = old.find((r) => r.contains(document.activeElement));
  const next = rows.map((d) => {
    const row = old.find((r) => r.id === rowId(d));
    if (row) changeRow(row, d);
    return row ?? deviceRow(d, h);
  });
  for (const r of old) if (!next.includes(r)) r.remove();
  next.forEach((r, i) => {
    if (r === held) while (list.children[i] !== r) list.append(list.children[i]!);
    else if (list.children[i] !== r) list.insertBefore(r, list.children[i] ?? null);
  });
  if (held && !next.includes(held)) focusText(host.querySelector("h1"));
  return true;
}

/**
 * The sensors sheet: each device with its state in words, Connect another sensor, Done. A device's row
 * and key have ids that stay the same, so a page patched in place keeps them, and the focus.
 */
export function sensorsSheet(rows: readonly SheetRow[], h: SheetHandlers): HTMLElement {
  return page(
    [h1("Sensors"), para(SHEET_NOTE, true)],
    [el("div", { class: "devs" }, rows.map((d) => deviceRow(d, h))), pageKey("sensors_add", "Connect another sensor", {}, () => h.add()), pageKey("done", "Done", { main: true }, () => h.done())],
  );
}

/** The sheet where no sensor can be connected: it says so and, in a browser, names what works. */
export function unsupportedSheet(w: UnsupportedWords, done: () => void): HTMLElement {
  return page(
    [h1(w.head, 3), ...(w.line === null ? [] : [para(w.line)]), para(SHEET_NOTE, true)],
    [el("div", { class: "duo solo" }, [pageKey("done", "Done", { main: true }, () => done())])],
  );
}
