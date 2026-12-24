// The rider's class view (docs/design/rider.md, "Layout"): top line, gel, clock with the position,
// the effort, the next rows and the one key, in one grid that never scrolls. Each part is drawn
// again only when what it shows has changed, so the key under the thumb survives the state
// messages. Text is only ever set with textContent. The effort values are white text, never a
// zone colour (rule 7); hue sits only on the gel and the next chips.
import { fitAgainOnFonts } from "../../companion/render/font-refit.ts";
import { zoneClass } from "../../design/zones.ts";
import { digits, el } from "../../room/dom.ts";
import { fitAgainOnTextSize } from "../../room/text-refit.ts";
import type { TextSizeRefit } from "../../room/text-refit.ts";
import { HINT } from "../core/effort-calc.ts";
import type { Effort } from "../core/effort-calc.ts";
import type { SensorKey, SensorView } from "../core/sensor-view.ts";
import type { ClockView, GelView, NextRow, RunView, TopView } from "../core/view.ts";
import { fitLargeText, releaseLargeText } from "./large-text.ts";
import { ROW_STEPS, dropNextRows } from "./next-rows.ts";
import { leaveKey, pageKey, rename, unitsInOne } from "./parts.ts";
import { renderSensorBlock } from "./sensors.ts";

export const WAKE_WORDS = "Set your screen to stay on";

const label = (text: string, cls = "lbl", lines = 1): HTMLElement => el("span", { class: cls, tier: "label", lines }, unitsInOne(text));

function renderTop(t: TopView, wake: boolean, quiet: boolean): HTMLElement {
  const first = t.alert
    ? el("span", { class: "link alert", tier: "label", lines: 2, text: t.alert })
    : el("span", { class: "link" }, [el("span", { class: "who-t", tier: "label", clamp: 1, text: t.who })]);
  if (t.alert && !quiet) first.setAttribute("role", "status");
  const time = el("span", { class: "ct" }, [el("span", { class: "val", tier: "minor" }, digits(t.time)), label(t.timeLabel, "")]);
  // Where the browser cannot keep the screen on, one line under the top line says so.
  return el("header", { class: "top" }, wake ? [first, time] : [first, time, label(WAKE_WORDS, "wake-l", 2)]);
}

/** `heading`: "Class complete" is the page's heading, which the phone apps move the focus to. */
function renderGel(g: GelView, heading: boolean): HTMLElement {
  if (g.blank) {
    const name = el("span", { class: "gel-name n", tier: "value", text: g.name });
    if (heading) {
      name.setAttribute("role", "heading");
      name.setAttribute("aria-level", "1");
    }
    return el("section", { class: "gel blank" }, [el("div", { class: "gel-txt" }, [name, el("span", { class: "gel-tg", tier: "minor" }, unitsInOne(g.sub))])]);
  }
  const name = el("span", { class: `gel-name n${g.name.length > 24 ? " long" : ""}`, tier: "value", lines: 2, clamp: 2, text: g.name });
  const txt = el("div", { class: "gel-txt" }, g.label ? [label(g.label), name] : [name]);
  return el("section", { class: `gel ${zoneClass(g.zone)}${g.down ? " down" : ""}` }, [el("span", { class: "gel-num n", tier: "gel", text: String(g.zone) }), txt]);
}

function renderClock(c: ClockView): HTMLElement {
  const lbl = el("span", { class: "lbl" }, [...(c.pill ? [el("span", { class: "pill", tier: "label", text: c.pill })] : []), el("span", { tier: "label", text: c.label })]);
  const cl = el("div", { class: "cl" }, [lbl, el("div", { class: `count n${c.est ? " est" : ""}`, tier: "hero" }, digits(c.time))]);
  const parts: Node[] = [cl];
  if (c.position) parts.push(el("div", { class: "song" }, [label("Position"), el("span", { class: "when n", tier: "value", text: c.position })]));
  return el("section", { class: "clock" }, parts);
}

function renderEffort(e: Effort): HTMLElement {
  const rows = e.rows.flatMap((r) => [
    label(r.label),
    el("div", { class: "ev" }, [el("span", { class: "n", tier: "value", text: r.value }), ...(r.unit ? [el("span", { class: "u", tier: "minor", text: r.unit })] : [])]),
  ]);
  return el("section", { class: "effort" }, e.hint ? [...rows, label(HINT, "hint", 3)] : rows);
}

function renderComing(rows: readonly NextRow[]): HTMLElement {
  if (rows.length === 0) return el("section", { class: "coming" }, [label("Next"), el("div", { class: "next" }, [el("span", { class: "v", tier: "minor", text: "End of class" })])]);
  return el(
    "section",
    { class: "coming" },
    rows.flatMap(([zone, name, len], k) => [
      k ? el("span", { class: "gap" }) : label("Next"),
      el("div", { class: "next" }, [el("span", { class: `chip ${zoneClass(zone)}`, tier: "minor", text: String(zone) }), el("span", { class: "v nm", tier: "minor", clamp: 1, text: name }), el("span", { class: "v dim", tier: "minor", text: len })]),
    ]),
  );
}

function nav(keys: Node[]): HTMLElement {
  const n = el("nav", keys.length > 1 ? { class: "two" } : {}, keys);
  n.setAttribute("aria-label", keys.length > 1 ? "Your numbers and sensors" : "Your numbers");
  return n;
}

type Part = "top" | "gel" | "clock" | "effort" | "done" | "coming" | "keys";
const ORDER: readonly Part[] = ["top", "gel", "clock", "effort", "done", "coming", "keys"];

/** The class view, kept on screen between updates. */
export class RiderRun {
  readonly root = el("main", { class: "run rider" });
  private readonly shown = new Map<Part, { key: string; node: HTMLElement }>();
  /** Ends the fitting on fonts and on the text size: for the page, when it replaces this view. */
  readonly release: () => void;
  private readonly myNumbers: () => void;
  private readonly sensors: (() => void) | null;
  private readonly leave: (() => void) | null;
  private readonly quiet: boolean;
  private readonly textSize: TextSizeRefit;
  /** What the view showed when large text was last fitted, the values of the running numbers aside. */
  private fittedWords = "";
  /** The words, the size of the view, the text size and the fonts it was last fitted in. */
  private fittedFor = "";
  /** What the top line shows but its time. */
  private topWords = "";

  /**
   * `sensors`: the second key's press; null where the page has no sensors key. `leave`: the press of
   * "Leave", which Class complete shows where My numbers was; null (the browser page): no such key.
   * `quiet`: the browser page, whose one live region says the top line's plate and the sensors'.
   */
  constructor(myNumbers: () => void, sensors: (() => void) | null = null, leave: (() => void) | null = null, quiet = false) {
    this.quiet = quiet;
    this.myNumbers = myNumbers;
    this.sensors = sensors;
    this.leave = leave;
    const offFonts = fitAgainOnFonts(this.root, () => this.fit());
    this.textSize = fitAgainOnTextSize(this.root, () => this.fit());
    this.release = () => {
      offFonts();
      this.textSize.release();
    };
  }

  private put(part: Part, value: unknown, draw: () => HTMLElement | null): void {
    const key = JSON.stringify(value ?? null);
    const old = this.shown.get(part);
    if (old?.key === key) return;
    const node = draw();
    const after = old ? old.node.nextSibling : this.place(part);
    old?.node.remove();
    if (!node) {
      this.shown.delete(part);
      return;
    }
    node.classList.add(part);
    this.root.insertBefore(node, after);
    this.shown.set(part, { key, node });
  }

  /**
   * The top line. In the phone apps a new time alone is written in its place, so a screen reader is
   * told of a plate when it comes and not again each second (app-rider-join.md, "Keyboard, screen
   * reader and focus").
   */
  private putTop(t: TopView, wake: boolean): void {
    const words = JSON.stringify([{ ...t, time: "" }, wake]);
    const old = this.shown.get("top");
    if (this.leave && old && words === this.topWords) {
      const key = JSON.stringify([t, wake]);
      if (key !== old.key) old.node.querySelector(".ct .val")?.replaceChildren(...digits(t.time));
      this.shown.set("top", { key, node: old.node });
      return;
    }
    this.topWords = words;
    this.put("top", [t, wake], () => renderTop(t, wake, this.quiet));
  }

  /** The foot row. New words of the sensors key are written on it, so either key keeps the focus and the finger on it. */
  private putKeys(done: boolean, k: SensorKey | null): void {
    const old = this.shown.get("keys")?.node;
    const second = old?.querySelectorAll("button")[1];
    if (old && second && k) {
      rename(second, k.action, k.label, k.dis);
      this.shown.set("keys", { key: JSON.stringify([done, k]), node: old });
      return;
    }
    this.put("keys", [done, k], () => {
      if (done) return this.leave ? el("nav", {}, [leaveKey(this.leave)]) : null;
      const mine = pageKey("my_numbers", "My numbers", { full: !k }, () => this.myNumbers());
      if (!k) return nav([mine]);
      const sensors: HTMLButtonElement = pageKey(k.action, k.label, { full: false, dis: k.dis }, () => (sensors.classList.contains("dis") ? undefined : this.sensors?.()));
      return nav([mine, sensors]);
    });
  }

  /** Where a new part goes: before the first part that comes after it. */
  private place(part: Part): Node | null {
    for (const p of ORDER.slice(ORDER.indexOf(part) + 1)) {
      const n = this.shown.get(p)?.node;
      if (n) return n;
    }
    return null;
  }

  /**
   * The next rows give way when the readings need the height (docs/design/sensors.md, "Fitting"):
   * three rows, then two, then one; the effort and the readings never do. The page calls it again when
   * the screen is resized or turned, since the room the readings have changes with it, and the view calls
   * it when fonts arrive (font-refit.ts) or the text size changes (text-refit.ts). Above the ordinary
   * text size more gives way, in an order of its own (large-text.ts). A turned phone tells of itself in
   * more than one way, and the browser tells of its fonts again: the view is fitted once.
   */
  fit(): void {
    this.textSize.fitted();
    if (this.situation() !== this.fittedFor) this.fitNow();
  }

  private situation(): string {
    return JSON.stringify([this.root.clientWidth, this.root.clientHeight, this.textSize.scale(), this.words(), [...document.fonts].map((f) => `${f.weight} ${f.status}`)]);
  }

  private fitNow(): void {
    this.textSize.fitted();
    const scale = this.textSize.scale();
    this.fittedWords = this.words();
    this.fittedFor = this.situation();
    if (scale > 1) return fitLargeText(this.root, scale);
    releaseLargeText(this.root);
    const coming = this.shown.get("coming")?.node;
    const effort = this.shown.get("effort")?.node;
    if (!coming || !effort?.classList.contains("sens")) return;
    // A plate in landscape moves the next rows under the countdown (sensors.css): hiding them frees nothing for the effort.
    if (effort.querySelector(".splate") && matchMedia("(orientation: landscape)").matches) return;
    // The effort sits in a track that may shrink to nothing, so its readings can spill over the next
    // rows without the page growing: either overflow makes the next rows give way.
    const over = (): boolean => this.root.scrollHeight > this.root.clientHeight || effort.scrollHeight > effort.clientHeight;
    for (let step = 1; step <= ROW_STEPS && over(); step += 1) dropNextRows(coming, step);
  }

  /**
   * All words of the view. Of a running time and of a reading only the number of characters counts:
   * the times' digits stand in cells of one width, and a reading is fitted with the widest digit.
   */
  private words(): string {
    const still = ".count, .ct .val, .rd .n";
    return [...this.shown.values()]
      .map(({ node }) => [...node.querySelectorAll<HTMLElement>("[data-tier], .gauge:not(.none)")].map((e) => (e.matches(still) ? e.textContent?.replace(/\d/g, "0") : e.textContent)).join("|"))
      .join("||");
  }

  update(v: RunView, wakeWorks: boolean, sv: SensorView | null = null): void {
    const wake = wakeWorks || v.done;
    const before = [this.shown.get("effort")?.key, this.shown.get("coming")?.key];
    this.putTop(v.top, wake);
    this.put("gel", v.gel, () => renderGel(v.gel, this.leave !== null));
    this.put("clock", v.clock, () => (v.clock ? renderClock(v.clock) : null));
    const block = v.effort ? (sv?.block ?? null) : null;
    const zone = v.gel.blank ? null : v.gel.zone;
    this.put("effort", [v.effort, block, block && zone], () => (block ? renderSensorBlock(block, zone, this.quiet) : v.effort ? renderEffort(v.effort) : null));
    this.put("done", v.done, () => (v.done ? el("p", {}, [el("span", { tier: "minor", lines: 2, text: "Thank you for riding." })]) : null));
    this.put("coming", v.coming, () => (v.coming ? renderComing(v.coming) : null));
    // Class complete has no sensors key, so a late change of it draws nothing again.
    const k = this.sensors && sv && !v.done ? sv.key : null;
    this.putKeys(v.done, k);
    // Above the ordinary text size any other word can take other room; the running numbers alone take none.
    const other = this.textSize.scale() > 1 ? this.words() !== this.fittedWords || before[1] !== this.shown.get("coming")?.key : before[0] !== this.shown.get("effort")?.key || before[1] !== this.shown.get("coming")?.key;
    if (other) this.fitNow();
  }
}
