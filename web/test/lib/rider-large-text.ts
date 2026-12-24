// What the rider page's large text is held to (docs/design/rider.md, "Large text"; issue #1363),
// against the same view at 100 %: the keys' boxes, no text smaller or showing less of itself, the
// order in which text gives way, and room that is used. What is read is in ../spec/page/rider-large.js.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import riderLarge from "../spec/page/rider-large.js";
import type { Group, LargeMeasure, LargeText } from "../spec/page/rider-large.js";
import type { Row } from "./measure.ts";
import { observed } from "./text-size.ts";

/** The steps a text may be held at, as a share of its size at 100 % (rider.md); the largest is the asked size. */
const STEPS = [1, 1.25, 1.5];
/** What gives way when the height runs out: the first first. */
const ORDER: readonly Group[] = ["hint", "detail", "more", "gauge", "label", "rest", "effort"];
/** What may be left out at larger text; the rest is always there. */
const MAY_GO: readonly Group[] = ["hint", "detail", "more"];

/** The page's text at `percent`, and what is on it fitted to that. */
export async function riderText(page: Page, percent: number): Promise<void> {
  const size = await page.evaluate((p) => {
    document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`);
    const probe = document.createElement("span");
    probe.style.fontSize = "100px";
    document.body.append(probe);
    const drawn = getComputedStyle(probe).fontSize;
    probe.remove();
    return drawn;
  }, percent);
  assert.equal(size, `${percent}px`, "the text kept its size: the view is no phone's, and the case shows nothing");
  await observed(page);
}

export const measureRider = async (page: Page, percent: number, was: LargeMeasure | null): Promise<LargeMeasure> =>
  page.evaluate(riderLarge, { scale: percent / 100, steps: STEPS, page: (await page.locator("main.run").count()) === 0, was });

/** What the page's own checks may say at larger text: a text may take more lines, and what may go is gone. */
export function otherRows(rows: readonly Row[], page: boolean): string[] {
  return rows.flatMap((r) => {
    if (r.result === "ok") return [];
    let left = r.result.replace(/^FAIL /, "").split("; ").filter((p) => !p.startsWith("wraps to "));
    if (r.text === "sensors: visible at once") left = left[0].replace("missing ", "").split(", ").filter((c) => !/^(hint|gauge\b.*)$/.test(c));
    // Below the first screen of a page that scrolls: read by the letters' boxes instead. And no text of
    // a page is cut to one line there: "Joined as" and the nickname take the lines they need.
    if (page) left = left.filter((p) => p !== "no visible ink" && !p.startsWith("shows more than "));
    return left.length ? [`${r.tier} "${r.text}": ${left.join("; ")}`] : [];
  });
}

export function largeProblems(was: LargeMeasure, at: LargeMeasure, percent: number): string[] {
  const out = [...at.problems, ...at.room];
  const scale = percent / 100;
  const before = new Map(was.texts.map((t) => [t.key, t]));
  const grew = (t: LargeText): number => t.size / (before.get(t.key)?.size ?? t.size);
  for (const [i, k] of was.keys.entries()) {
    const now = at.keys[i];
    if (!now || k.some((v, j) => Math.abs(v - now[j]) > 1)) out.push(`key ${i + 1} is at ${now?.join(" ")}, at 100 % ${k.join(" ")}`);
  }
  for (const t of was.texts) {
    const now = at.texts.find((o) => o.key === t.key);
    if (!t.shown) continue;
    if (!now?.shown) {
      if (!MAY_GO.includes(t.group)) out.push(`"${t.key}" is not shown`);
      continue;
    }
    if (now.size < t.size - 0.05) out.push(`"${t.key}" is ${now.size} px, ${t.size} at 100 %`);
    if (now.seen < t.seen) out.push(`"${t.key}" shows ${now.seen} letters, ${t.seen} at 100 %`);
    // A page's text is at the asked size, but for one that is too wide for the screen.
    if (t.group === "page" && !now.full && grew(now) < scale - 0.02) out.push(`"${t.key}" is held at ${grew(now).toFixed(2)} and is not too wide`);
  }
  const words = at.texts.filter((t) => t.group === "key").map((t) => t.size);
  if (Math.max(...words) - Math.min(...words) > 0.1) out.push(`the keys' words are ${words.join(" and ")} px`);
  // The order: none is larger than one that gives way after it, but for one held for its width.
  const ordered = at.texts.filter((t) => t.shown && ORDER.includes(t.group) && before.has(t.key));
  for (const first of ordered) {
    for (const later of ordered) {
      if (ORDER.indexOf(first.group) >= ORDER.indexOf(later.group) || later.full) continue;
      if (grew(first) > grew(later) + 0.02) out.push(`"${later.key}" is held (${grew(later).toFixed(2)}) before "${first.key}" (${grew(first).toFixed(2)})`);
    }
  }
  return out;
}
