// The companion's class view, open on the fake live process at a text size, and changed under the
// reader: for the specs that hold the keys in place (companion.md, "Large text").
import assert from "node:assert/strict";
import type { Browser } from "playwright-core";
import { parseInbound } from "../../src/companion/core/wire.ts";
import { openCompanion } from "./companion-fake.ts";
import type { Fake } from "./companion-fake.ts";
import { largeText, measureLargeText } from "./companion-large-text.ts";
import { SECRET43, examples } from "./live-examples.ts";

const TOKEN = `cbp_ctl_${SECRET43}`;
export type State = Record<string, unknown>;
export const recorded = (name: string): State => examples("companion-state", "valid").find((e) => e.name.endsWith(`/${name}.json`))?.value as State;

export const FOLLOWING: State = recorded("following-locked");
export const MANUAL: State = { ...FOLLOWING, link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] };
export const NOTICE: State = recorded("resync-announced");
export const cue = (s: State, text: string): State => ({ ...s, now: { ...(s.now as object), cue: text } });

let seq = 1000;
/** Sends `state` as the newest and waits until it is drawn. */
export async function send(f: Fake, state: State): Promise<void> {
  const s: State = { ...state, seq: ++seq };
  assert.equal(parseInbound(JSON.stringify(s))?.type, "companion_state", "off the contract");
  f.live.send(s);
  const text = (s.now as { cue: string }).cue;
  const length = (s.next as { lengthMs: number }[])[0]?.lengthMs / 1000;
  await f.page.waitForFunction(([t, l]) => document.querySelector(".cue")?.textContent === t && document.querySelector(".next .dim")?.textContent === l, [text, `${Math.floor(Number(length) / 60)}:${String(Number(length) % 60).padStart(2, "0")}`] as const);
}

/** The class view on `state`, on a phone of this size with its text at `percent`. */
export async function openAt(browser: Browser, width: number, height: number, percent: number, state: State): Promise<Fake> {
  const f = await openCompanion(browser, { width, height, mobile: true, clock: true, stored: TOKEN });
  for (let i = 0; i < 300 && !f.live.sent.length; i++) await new Promise((done) => setTimeout(done, 20));
  await f.page.clock.runFor(100);
  f.live.send({ ...state, seq: ++seq });
  await f.page.waitForSelector(".run .count");
  await f.page.evaluate(async () => void (await Promise.all([...document.fonts].map((face) => face.load()))));
  if (percent !== 100) await largeText(f.page, percent);
  return f;
}

/** The box of each key, and of the notice in the keys' place. */
export const places = (f: Fake): Promise<string[]> =>
  f.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".key, .notice")].map((k) => {
    const r = k.getBoundingClientRect();
    return `${k.dataset.action ?? "notice"}${k.dataset.delta ?? ""} ${[r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(" ")}`;
  }));
/** What the fitting can get wrong after a change. */
export async function wrong(f: Fake): Promise<string[]> {
  const at = await measureLargeText(f.page);
  return [...at.keys, ...at.cue, ...at.dropped];
}
/** Where a press on `key` begins: 4 px under its top edge. */
export async function top(f: Fake, key: string): Promise<{ x: number; y: number }> {
  const box = (await f.page.locator(key).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + 4 };
}
export const sent = (f: Fake, action: string): number => f.live.sent.filter((t) => t.includes('"command"') && t.includes(`"${action}"`)).length;
