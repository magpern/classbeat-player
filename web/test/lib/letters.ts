// Whether the letters of a name that is cut at its box are whole (issue #1359): the lowest and the
// highest letters of its face must stay inside that box on the lines it shows, and nothing of a line
// it does not show may come into it. From the face's own measures and the lines the browser laid
// out, not from pixels.
import type { Page } from "playwright-core";

export const NAMES = ".gel-name, .next .nm, .intro h1";

/** What is wrong with the letters of each name on the page, in px, and words of a shown line that are not painted. */
export const cutLetters = (page: Page, names = NAMES): Promise<string[]> =>
  page.evaluate(async (selector) => {
    await document.fonts.ready;
    const canvas = document.createElement("canvas").getContext("2d")!;
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>(selector)) {
      const s = getComputedStyle(e);
      if (!e.textContent?.trim() || !e.getClientRects().length) continue;
      canvas.font = `${s.fontWeight} 1000px ${s.fontFamily}`;
      const size = parseFloat(s.fontSize) / 1000;
      const [low, high, cap] = [canvas.measureText("gjpqy").actualBoundingBoxDescent, canvas.measureText("ÅÉ").actualBoundingBoxAscent, canvas.measureText("H").actualBoundingBoxAscent];
      // The ascent at the size drawn, in the whole px the browser puts the baseline by.
      canvas.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const face = canvas.measureText("H").fontBoundingBoxAscent;
      const box = e.getBoundingClientRect();
      // The lines the text is laid out in, but not those that are not painted.
      const rects: DOMRect[] = [];
      const name = `${e.className || e.tagName} "${e.textContent.slice(0, 24)}"`;
      const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        range.selectNodeContents(node);
        const lines = [...range.getClientRects()].filter((r) => r.width > 0);
        if (getComputedStyle(node.parentElement!).getPropertyValue("-webkit-text-fill-color") !== "rgba(0, 0, 0, 0)") rects.push(...lines);
        else if (lines.some((r) => (r.top + r.bottom) / 2 < box.bottom)) out.push(`${name}: "${node.textContent}" is on a line that shows and is not painted`);
      }
      // The rest is about what clips at its box.
      if (s.overflowY === "visible") continue;
      // A line shows when its middle is inside the box; its baseline is the face's ascent under its top.
      const baseline = (r: DOMRect): number => r.top + face;
      const shown = rects.filter((r) => (r.top + r.bottom) / 2 < box.bottom);
      const below = Math.max(...shown.map(baseline)) + low * size - box.bottom;
      const above = box.top - (Math.min(...shown.map(baseline)) - high * size);
      const peek = Math.max(0, ...rects.filter((r) => !shown.includes(r)).map((r) => box.bottom - (baseline(r) - cap * size)));
      if (below > 0.5) out.push(`${name}: ${below.toFixed(1)} px of the lowest letters are cut`);
      if (above > 0.5) out.push(`${name}: ${above.toFixed(1)} px of the highest letters are cut`);
      if (peek > 0.5) out.push(`${name}: ${peek.toFixed(1)} px of a line it does not show are seen`);
    }
    return out;
  }, names);
