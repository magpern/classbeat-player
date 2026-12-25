// What is wrong with a page at any text size (issue #1370; docs/design/app.md, "Large text on the app's
// pages"): measured in the page itself, on the keys, fields and letters as they are drawn.
import type { Page } from "playwright-core";

/**
 * The faults of the page as it stands, in words: nothing when all is well. Nothing is sideways; every
 * key, switch, field and class row is at least 64 px high and wide (app.md, A6; rider.md) and anything
 * else pressed 48 px; all are apart and reached by scrolling; a typed class code and the placeholder of
 * the field with the focus are whole; no text lies over another or over a key; no word is broken or cut,
 * and with larger text none comes within 8 px of its key's sides.
 */
export const faults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const name = (e: Element): string => (e.id || e.textContent || e.className).trim().slice(0, 24);
    const seen = (e: Element): boolean => e.getClientRects().length > 0 && !e.closest("#spoken, .unsaid, [aria-hidden=true]") && getComputedStyle(e).visibility === "visible";
    // A sheet over the page: only what is on it is shown and can be pressed.
    const sheet = document.querySelector(".follow-sheet:not([hidden])");
    const scope = sheet ?? document.body;
    const at = window.scrollY;
    for (const s of [document.documentElement, sheet]) if (s && s.scrollWidth > s.clientWidth + 0.5) out.push(`scrolls sideways: ${s.scrollWidth} in ${s.clientWidth}`);
    const targets = [...scope.querySelectorAll<HTMLElement>("button, input")].filter(seen);
    const boxes = targets.map((e) => e.getBoundingClientRect());
    const apart = (a: DOMRect, b: DOMRect): number => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);

    interface Line {
      readonly of: Element;
      readonly r: DOMRect;
      readonly words: string;
    }
    const lines: Line[] = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) {
      const of = text.parentElement!;
      if (!text.data.trim() || !seen(of) || of.closest("script, style")) continue;
      for (const word of text.data.matchAll(/[^\s-]+-?/g)) {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (new Set(rects.map((r) => Math.round(r.top))).size > 1) out.push(`"${word[0]}" is broken over two lines`);
        for (const r of rects) lines.push({ of, r, words: word[0] });
      }
    }
    for (const { of, r, words } of lines) {
      if (r.left < -0.5 || r.right > document.documentElement.clientWidth + 0.5) out.push(`"${words}" is off the side`);
      if (r.top + window.scrollY < -0.5 && !sheet) out.push(`"${words}" is above the page`);
      // Cut by a box that hides what is over its edge; a box that scrolls shows it.
      for (let box: Element | null = of; box && box !== document.body && box !== sheet; box = box.parentElement) {
        const s = getComputedStyle(box);
        const b = box.getBoundingClientRect();
        if (s.overflowX !== "visible" && (r.left < b.left - 0.5 || r.right > b.right + 0.5)) out.push(`"${words}" is cut at the side by ${name(box)}`);
        // A line's box is higher than its letters: more than a share of it over the edge is a cut.
        if (s.overflowY !== "visible" && (r.top < b.top - 0.15 * r.height || r.bottom > b.bottom + 0.15 * r.height)) out.push(`"${words}" is cut above or below by ${name(box)}`);
      }
    }
    // A line's box takes its face's ascent and descent: lines of one text may share a pixel or two.
    const over = (a: DOMRect, b: DOMRect): boolean => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.15 * Math.min(a.height, b.height);
    lines.forEach((a, i) => {
      // "Class complete" (.gel-name) and the time under it (.gel-tg) are the rider page's own, set so that their ink does not meet
      // while their boxes do (companion.css, ".gel.blank"). Those two only.
      const pair = (b: Line): boolean => !!a.of.closest(".gel.blank .gel-name") && !!b.of.closest(".gel.blank .gel-tg");
      for (const b of lines.slice(i + 1)) if (a.of !== b.of && !pair(b) && over(a.r, b.r)) out.push(`"${a.words}" lies over "${b.words}"`);
    });

    targets.forEach((t, i) => {
      const a = boxes[i]!;
      const least = t.matches(".key, .input") ? 64 : 48;
      if (a.height < least - 0.5 || a.width < least - 0.5) out.push(`${name(t)} is ${Math.round(a.width)} x ${Math.round(a.height)}`);
      boxes.slice(i + 1).forEach((b, k) => apart(a, b) < 11.5 && out.push(`${name(t)} and ${name(targets[i + 1 + k]!)} are ${Math.round(apart(a, b))} px apart`));
      for (const l of lines) if (!t.contains(l.of) && apart(a, l.r) < -0.5) out.push(`${name(t)} covers "${l.words}"`);
    });
    // The class code is eight letters: what is typed of it is all in its field.
    for (const t of targets) if (t.id === "rider-code" && t.scrollWidth > t.clientWidth + 1) out.push(`the typed code is cut: ${t.scrollWidth} in ${t.clientWidth}`);
    const size = document.documentElement.style.getPropertyValue("-webkit-text-size-adjust");
    if (size !== "" && size !== "100%") {
      targets.forEach((t, i) => {
        const a = boxes[i]!;
        for (const l of lines) if (t.contains(l.of) && Math.min(l.r.left - a.left, a.right - l.r.right) < 7.5) out.push(`"${l.words}" is ${Math.round(Math.min(l.r.left - a.left, a.right - l.r.right))} px from the side of ${name(t)}`);
      });
    }
    // An empty field with the focus shows its placeholder: whole, not cut through a letter.
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.value === "" && field.placeholder !== "") {
      const s = getComputedStyle(field);
      const word = document.createElement("span");
      const of = getComputedStyle(field, "::placeholder");
      for (const p of ["font-family", "font-size", "font-weight", "letter-spacing", "text-transform"]) word.style.setProperty(p, of.getPropertyValue(p));
      // The computed size is the drawn one already: the text size must not enlarge it once more.
      word.style.cssText += "position:absolute;white-space:pre;-webkit-text-size-adjust:none";
      word.textContent = field.placeholder;
      document.body.append(word);
      const [wide, room] = [word.getBoundingClientRect().width, field.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)];
      word.remove();
      if (wide > room + 0.5) out.push(`the placeholder "${field.placeholder}" is cut: ${Math.round(wide)} in ${Math.round(room)}`);
    }
    // A finger scrolls the sheet, or a page whose body lets it: else what is below the screen stays there.
    if (!sheet && getComputedStyle(document.body).overflowY === "hidden") {
      for (const l of lines) if (l.r.bottom + at > innerHeight + 0.15 * l.r.height) out.push(`"${l.words}" is below a page that does not scroll`);
      targets.forEach((t, i) => boxes[i]!.bottom + at > innerHeight + 0.5 && out.push(`${name(t)} is below a page that does not scroll`));
    }
    // Reached: scrolled to, each key and field is what a finger on it meets, over its whole height.
    for (const t of targets) {
      t.scrollIntoView({ block: "center", behavior: "instant" });
      const r = t.getBoundingClientRect();
      for (const y of [r.top + 4, (r.top + r.bottom) / 2, r.bottom - 4]) {
        const met = document.elementFromPoint((r.left + r.right) / 2, y);
        if (!met || !t.contains(met)) out.push(`${name(t)} is not met at ${Math.round(y)}: ${met ? name(met) : "off the screen"}`);
      }
    }
    sheet?.scrollTo(0, 0);
    window.scrollTo(0, at);
    return [...new Set(out)];
  });

/** The focused field and its error line, where the field has a mistake: both wholly on the screen. */
export const errorInSight = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement) || field.getAttribute("aria-invalid") !== "true") return ["the focus is on no field with a mistake"];
    const error = document.getElementById(field.getAttribute("aria-describedby")!)!;
    return [field, error].flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.top >= -0.5 && r.bottom <= innerHeight + 0.5 ? [] : [`${e === field ? "the field" : "its error"} is off the screen: ${Math.round(r.top)} to ${Math.round(r.bottom)} of ${innerHeight}`];
    });
  });

export interface Words {
  /** The words, and which of the page's equal ones they are. */
  readonly name: string;
  readonly px: number;
  /** The main heading's own, or one of the texts after it. */
  readonly part: "heading" | "below" | "above";
}

/** Every text of the page, or of the sheet over it, with the size it is drawn at. */
export const textSizes = (page: Page): Promise<Words[]> =>
  page.evaluate(() => {
    const scope = document.querySelector(".follow-sheet:not([hidden])") ?? document.body;
    const heading = [...scope.querySelectorAll("h1, [role=heading]")].find((h) => h.getClientRects().length > 0);
    const seen = new Map<string, number>();
    const walk = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    const out: Words[] = [];
    for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) {
      const of = text.parentElement!;
      const words = text.data.trim();
      if (!words || of.getClientRects().length === 0 || of.closest("#spoken, .unsaid, [aria-hidden=true], script, style")) continue;
      const nth = seen.get(words) ?? 0;
      seen.set(words, nth + 1);
      const part = !heading ? "above" : heading.contains(of) ? "heading" : heading.compareDocumentPosition(of) & Node.DOCUMENT_POSITION_FOLLOWING ? "below" : "above";
      out.push({ name: `${words} (${nth + 1})`, px: parseFloat(getComputedStyle(of).fontSize), part });
    }
    return out;
  });

/** With the text at 200 %: nothing is smaller than at 100 %, and the main heading is larger than what is under it. */
export function sizeFaults(ordinary: readonly Words[], large: readonly Words[]): string[] {
  const was = new Map(ordinary.map((w) => [w.name, w.px]));
  const heading = Math.min(...large.filter((w) => w.part === "heading").map((w) => w.px));
  return large.flatMap((w) => [
    ...(w.px < (was.get(w.name) ?? 0) - 0.5 ? [`"${w.name}" is smaller than at 100 %: ${Math.round(w.px)} px`] : []),
    ...(w.part === "below" && w.px > heading - 0.5 ? [`"${w.name}" is ${Math.round(w.px)} px, not below the heading's ${Math.round(heading)} px`] : []),
  ]);
}
