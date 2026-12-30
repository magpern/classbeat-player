// The room around each gauge of the rider's class view (docs/design/rider.md, "A gauge sideways"): from
// the tail of a "bpm" over it, as the letters are drawn, and to the letters under it.
import type { Page } from "playwright-core";

export interface GaugeAir {
  /** "bpm over" the gauge, or the words under it. */
  readonly what: string;
  /** In CSS px; under 0, they are over each other. */
  readonly air: number;
  readonly under: boolean;
}

export const gaugeAir = (page: Page): Promise<GaugeAir[]> =>
  page.evaluate(() => {
    const pen = document.createElement("canvas").getContext("2d")!;
    const shown = (e: Element): boolean => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    /** The box of each run of text, as its letters are drawn. */
    const words = [...document.querySelectorAll<HTMLElement>(".run [data-tier]")].filter(shown).flatMap((e) => {
      const nodes = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      const found: { text: string; left: number; right: number; top: number; bottom: number }[] = [];
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        const text = node.textContent!.trim();
        if (!text) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const [box, css] = [range.getBoundingClientRect(), getComputedStyle(node.parentElement!)];
        pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
        const m = pen.measureText(node.textContent!);
        const base = box.top + (m.fontBoundingBoxAscent * box.height) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
        found.push({ text, left: box.left, right: box.right, top: base - m.actualBoundingBoxAscent, bottom: base + m.actualBoundingBoxDescent });
      }
      return found;
    });
    return [...document.querySelectorAll(".sens .gauge:not(.none)")].filter(shown).flatMap((gauge) => {
      const g = gauge.getBoundingClientRect();
      const across = words.filter((w) => w.left < g.right && w.right > g.left);
      const middle = (g.top + g.bottom) / 2;
      const over = across.filter((w) => w.text === "bpm" && (w.top + w.bottom) / 2 < middle && w.bottom > g.top - 40).map((w) => ({ what: "bpm over", air: g.top - w.bottom, under: false }));
      const under = across.filter((w) => (w.top + w.bottom) / 2 >= middle && w.top < g.bottom + 40).map((w) => ({ what: w.text, air: w.top - g.bottom, under: true }));
      return [...over, ...under];
    });
  });
