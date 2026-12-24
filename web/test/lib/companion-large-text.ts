// What the large-text check reads from the companion's class view, and what it holds it to (issue
// #1340, AC1 to AC6): the keys' places, the digit cells, the cue, broken words, and the size of
// every text against the same view at 100 %. Overlaps and the other measurable checks come from
// companion-measure.ts.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { FLOORS } from "../spec/page/companion-checks.js";
import type { Row } from "./measure.ts";
import { observed } from "./text-size.ts";

export interface Text {
  /** Cap height in CSS px; 0: not on the screen. */
  readonly cap: number;
  /** The font size in CSS px; 0: not on the screen. */
  readonly size: number;
  /** Cut: by an ellipsis, a clamp, a box that clips or the edge of the screen. */
  readonly cut: boolean;
  /** The K1 tier it is in, where the element steps down to another one. */
  readonly tier: string;
  /** The share of its width that shows: under 1 where it ends in an ellipsis. */
  readonly shows: number;
  /** Its next step larger is too wide: held for its width, which is not the height running out. */
  readonly full: boolean;
}

export interface Measure {
  readonly texts: Readonly<Record<string, Text>>;
  /** AC1: what is wrong with the keys and the scroll. */
  readonly keys: readonly string[];
  /** AC2: digit cells narrower than their digit. */
  readonly cells: readonly string[];
  /** AC3: what is wrong with the cue. */
  readonly cue: readonly string[];
  /** AC4: words and times broken inside themselves. */
  readonly broken: readonly string[];
  readonly width: number;
  readonly height: number;
  /** A next row that is dropped although it has room. */
  readonly dropped: readonly string[];
}

/** The page's text at `percent`, and every view fitted to it. */
export async function largeText(page: Page, percent: number): Promise<void> {
  const size = (): Promise<string> => page.evaluate(() => getComputedStyle(document.querySelector(".run > span[aria-hidden]")!).fontSize);
  await page.evaluate((p) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`), percent);
  await observed(page);
  assert.equal(await size(), `${percent}px`, "the text kept its size: the view is no phone's, and the case shows nothing");
}

/** The texts the sizes are compared for: what AC5 keeps on the screen, and what AC6 orders. */
const TEXTS: Readonly<Record<string, string>> = {
  "zone number": ".gel-num",
  "zone name": ".gel-name",
  "time left": ".count",
  cue: ".cue",
  "next zone": ".next .chip",
  "next name": ".next .nm",
  "pause word": "[data-action=pause] .kl, [data-action=resume] .kl, [data-action=start] .kl",
  "skip word": "[data-action=skip] .kl",
  "undo word": "[data-action=undo_resync] .kl",
  "song title": ".song .st",
  "back word": '[data-delta="-5000"] .kl',
  "forward word": '[data-delta="5000"] .kl',
  artist: ".song .sa",
  "second next row": ".next ~ .next .nm",
  "interval label": ".cl .lbl",
  "music link": ".top .link",
  "time to the song": ".song .when",
};

export function measureLargeText(page: Page): Promise<Measure> {
  return page.evaluate((selectors) => {
    const view = document.documentElement;
    const [width, height] = [view.clientWidth, view.clientHeight];
    const canvas = document.createElement("canvas").getContext("2d")!;
    const shown = (e: Element): boolean => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    const textRects = (node: Node): DOMRect[] => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter((r) => r.width > 0);
    };
    const outside = (r: DOMRect, b: { left: number; top: number; right: number; bottom: number }, by: number): boolean =>
      r.left < b.left - by || r.right > b.right + by || r.top < b.top - by || r.bottom > b.bottom + by;
    const screen = { left: 0, top: 0, right: width, bottom: height };

    const run = document.querySelector<HTMLElement>(".run")!;
    /** What shows of a song title or artist. */
    const share = (): number[] => [...run.querySelectorAll<HTMLElement>(".song .st, .song .sa")].map((e) => (e.scrollWidth ? Math.min(1, e.clientWidth / e.scrollWidth) : 1));
    const rects = (): string => [...run.querySelectorAll(".key, .notice")].map((k) => k.getBoundingClientRect()).map((r) => `${r.x.toFixed(0)} ${r.y.toFixed(0)} ${r.width.toFixed(0)} ${r.height.toFixed(0)}`).join(", ");
    const sideways = (): number => [...run.querySelectorAll<HTMLElement>(".top, .gel, .gel-txt, .gel-name, .gel-tg, .clock, .when, .coming > .next:first-of-type, .coming > .next:first-of-type .nm")].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
    /**
     * Whether `e` alone, a step of a quarter larger, is too wide: for the screen, for a song title
     * beside it or, a key's word, for its key, which keeps its size.
     */
    const tooWideLarger = (e: HTMLElement, onKey: boolean): boolean => {
      // The two nudge words have one size: they grow together.
      const all = onKey && e.closest("[data-action=nudge]") ? [...run.querySelectorAll<HTMLElement>("[data-action=nudge] .kl")] : [e];
      const was = all.map((w) => w.getAttribute("style"));
      const [wide, shares, places] = [sideways(), share(), rects()];
      const wrap = run.style.overflowWrap;
      run.style.overflowWrap = "normal";
      const narrow = sideways();
      // An em or px size set here is drawn at the text size, as every size is.
      const sizes = all.map((w) => parseFloat(getComputedStyle(w).fontSize));
      const scale = parseFloat(getComputedStyle(run.querySelector(":scope > span[aria-hidden]")!).fontSize) / 100;
      all.forEach((w, i) => w.style.setProperty("font-size", `${(sizes[i] * 1.25) / scale}px`));
      const found = sideways() > Math.max(wide, narrow) || share().some((s, i) => s < shares[i] - 0.01) || (onKey && (rects() !== places || all.some((w) => w.scrollWidth > w.closest(".key")!.clientWidth)));
      all.forEach((w, i) => (w.style.cssText = was[i] ?? ""));
      run.style.overflowWrap = wrap;
      return found;
    };
    const texts: Record<string, { cap: number; size: number; cut: boolean; tier: string; shows: number; full: boolean }> = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const e = document.querySelector<HTMLElement>(selector);
      if (!e || !shown(e)) {
        texts[name] = { cap: 0, size: 0, cut: false, tier: "", shows: 0, full: false };
        continue;
      }
      const s = getComputedStyle(e);
      const size = parseFloat(s.fontSize);
      canvas.font = `${s.fontWeight} 100px ${s.fontFamily}`;
      const cap = (canvas.measureText("H").actualBoundingBoxAscent / 100) * size;
      const lh = parseFloat(s.lineHeight);
      const clips = s.overflow !== "visible";
      let cut = clips && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + lh / 2);
      // The box, not the glyphs' line boxes: a line-height under 1 lets those reach past it.
      const box = e.getBoundingClientRect();
      cut ||= outside(box, screen, 0.5);
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).overflow !== "visible") cut ||= outside(box, a.getBoundingClientRect(), 1);
      }
      texts[name] = { cap: Math.round(cap * 100) / 100, size: Math.round(size * 100) / 100, cut, tier: s.getPropertyValue("--tier").trim(), shows: Math.round(Math.min(1, e.clientWidth && e.scrollWidth ? e.clientWidth / e.scrollWidth : 1) * 1000) / 1000, full: tooWideLarger(e, name.endsWith(" word")) };
    }

    const keys: string[] = [];
    const boxes = [...document.querySelectorAll<HTMLElement>(".key")].filter(shown).map((k) => ({ name: `${k.dataset.action}${k.dataset.delta ?? ""}`, r: k.getBoundingClientRect() }));
    for (const [i, k] of boxes.entries()) {
      if (outside(k.r, screen, 0.5)) keys.push(`${k.name} is not wholly on the screen (${Math.round(k.r.top)} to ${Math.round(k.r.bottom)})`);
      if (k.r.width < 63.5 || k.r.height < 63.5) keys.push(`${k.name} is ${k.r.width.toFixed(0)} x ${k.r.height.toFixed(0)} px`);
      for (const o of boxes.slice(i + 1)) {
        const gap = Math.max(o.r.left - k.r.right, k.r.left - o.r.right, o.r.top - k.r.bottom, k.r.top - o.r.bottom);
        if (gap < 11.5) keys.push(`${k.name} and ${o.name} are ${gap.toFixed(1)} px apart`);
      }
    }
    if (view.scrollHeight > height + 0.5 || view.scrollWidth > width + 0.5 || run.scrollTop || view.scrollTop) keys.push(`the page scrolls (${view.scrollWidth} x ${view.scrollHeight})`);

    const cells = [...document.querySelectorAll<HTMLElement>(".run .d")].flatMap((d) => {
      const cell = d.getBoundingClientRect().width;
      const digit = Math.max(...textRects(d).map((r) => r.width));
      return cell < digit - 0.75 ? [`a digit of ${digit.toFixed(1)} px in a cell of ${cell.toFixed(1)}`] : [];
    });

    const cue: string[] = [];
    const c = document.querySelector<HTMLElement>(".cue")!;
    const cs = getComputedStyle(c);
    if (!shown(c)) cue.push("the cue is not shown");
    if (c.scrollHeight > c.clientHeight + 1 || c.scrollWidth > c.clientWidth + 1) cue.push(`the cue needs ${c.scrollWidth} x ${c.scrollHeight} and has ${c.clientWidth} x ${c.clientHeight}`);
    if (cs.textOverflow === "ellipsis" || cs.webkitLineClamp !== "none") cue.push("the cue may end in an ellipsis");
    if (outside(c.getBoundingClientRect(), screen, 0.5)) cue.push("the cue is not wholly on the screen");

    // Every word of a text element, over the digit cells: its letters are on one line.
    const broken: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>(".run [data-tier]")) {
      if (!shown(e)) continue;
      const letters: { node: Node; at: number }[] = [];
      const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      let all = "";
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        for (let i = 0; i < t.textContent!.length; i++) letters.push({ node: t, at: i });
        all += t.textContent;
      }
      const line = parseFloat(getComputedStyle(e).fontSize) / 2;
      // In the notice's heading a time is a number with its unit.
      const words = e.matches(".notice .h") ? /\d+[ \u00a0]s\b|[^ \n\u00a0-]+-?/g : /[^ \n\u00a0-]+-?/g;
      for (const word of all.matchAll(words)) {
        const tops = [...word[0]].map((_, i) => {
          const l = letters[word.index + i];
          const range = document.createRange();
          range.setStart(l.node, l.at);
          range.setEnd(l.node, l.at + 1);
          return range.getClientRects()[0]?.top;
        });
        const found = tops.filter((t) => t !== undefined);
        if (found.length && Math.max(...found) - Math.min(...found) > line) broken.push(`"${word[0]}" is broken`);
      }
    }
    // A dropped next row, put back for a moment: it has to take the room from something.
    const dropped: string[] = [];
    const row = run.querySelector<HTMLElement>(".coming > .next.cut");
    if (row && !run.classList.contains("tight")) {
      // With the widest time to the song: what fits must not change as it counts down.
      const when = run.querySelector<HTMLElement>(".song .when");
      const words = when?.textContent ?? "";
      if (when) when.textContent = words.replace(/\d/g, "5");
      const both = [row, row.previousElementSibling as HTMLElement];
      for (const e of both) e.classList.remove("cut");
      const foot = run.getBoundingClientRect().bottom - parseFloat(getComputedStyle(run).paddingBottom);
      const short = c.scrollHeight > c.clientHeight + 1 || run.querySelector(".keys")!.getBoundingClientRect().bottom > foot + 1;
      if (!short) dropped.push(`"${row.textContent}" is dropped and has room`);
      for (const e of both) e.classList.add("cut");
      if (when) when.textContent = words;
    }
    return { texts, keys, cells, cue, broken, width, height, dropped };
  }, TEXTS);
}

/** The order in which text is held below the phone's size (AC6): the first gives way first. */
const ORDER: readonly (readonly string[])[] = [["song title", "artist"], ["second next row"], ["interval label", "music link"], ["zone number", "zone name", "time left", "next name", "time to the song"], ["cue", "pause word", "skip word", "undo word", "back word", "forward word"]];
/** AC5: visible at once, no smaller than at 100 % and no lower than its K1 floor with 5 %. */
const AT_ONCE: Readonly<Record<string, keyof typeof FLOORS>> = { "zone number": "gel", "zone name": "value", "time left": "hero", cue: "text", "next zone": "minor", "next name": "minor", "pause word": "minor", "skip word": "minor", "undo word": "minor", "back word": "minor", "forward word": "minor" };

export function problemsOf(ordinary: Measure, at: Measure, rows: readonly Row[], percent: number): string[] {
  const out = [...at.keys.map((p) => `AC1: ${p}`), ...at.cells.map((p) => `AC2: ${p}`), ...at.cue.map((p) => `AC3: ${p}`), ...at.broken.map((p) => `AC4: ${p}`)];
  // The other measurable checks (overlaps, contrast, floors). A text may take more lines than at
  // 100 %: that no word breaks is held above.
  for (const r of rows) {
    if (r.result === "ok") continue;
    const left = r.result.replace(/^FAIL /, "").split("; ").filter((p) => !p.startsWith("wraps to "));
    if (left.length) out.push(`AC2: ${r.tier} "${r.text}": ${left.join("; ")}`);
  }
  const land = at.width > at.height;
  for (const [name, tier] of Object.entries(AT_ONCE)) {
    const [was, is] = [ordinary.texts[name], at.texts[name]];
    if (!was.size) continue;
    if (!is.size) out.push(`AC5: the ${name} is not shown`);
    else {
      if (is.cut) out.push(`AC5: the ${name} is cut`);
      if (is.size < was.size - 0.05) out.push(`AC5: the ${name} is ${is.size} px, ${was.size} at 100 %`);
      const [portrait, landscape, px] = FLOORS[(is.tier || tier) as keyof typeof FLOORS];
      const floor = Math.max((land ? landscape : portrait) * at.height, px) * 1.05;
      if (is.cap < floor - 0.05) out.push(`AC5: the ${name} has a cap of ${is.cap} px, under ${floor.toFixed(1)}`);
    }
  }
  // A song title or artist never shows less than at 100 %.
  for (const name of ["song title", "artist"]) {
    const [was, is] = [ordinary.texts[name], at.texts[name]];
    if (was.size && (!is.size || is.shows < was.shows - 0.01)) out.push(`design: the ${name} shows ${is.shows} of it, ${was.shows} at 100 %`);
  }
  const [back, forward] = [at.texts["back word"].size, at.texts["forward word"].size];
  if (Math.abs(back - forward) > 0.5) out.push(`design: "Back 5 s" is ${back} px and "Forward 5 s" ${forward} px`);
  out.push(...at.dropped.map((p) => `rows: ${p}`));
  // How far each text grew; one that is not shown any more was held as far as can be.
  const grew = (name: string): number | null => (ordinary.texts[name].size ? (at.texts[name].size ? at.texts[name].size / ordinary.texts[name].size : 1) : null);
  for (const [i, group] of ORDER.entries()) {
    for (const first of group) {
      for (const later of ORDER.slice(i + 1).flat().filter((name) => !at.texts[name].full)) {
        const [a, b] = [grew(first), grew(later)];
        // The zone name and the cue stop at 105 % (companion.md): there they are held as far as
        // they are ever held.
        const floored = (first === "zone name" || first === "cue") && a !== null && a <= 1.07;
        if (a !== null && b !== null && a > b + 0.02 && !floored) out.push(`AC6: the ${later} is held (${b.toFixed(2)}) before the ${first} (${a.toFixed(2)}) at ${percent} %`);
      }
    }
  }
  return out;
}
