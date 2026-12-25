// The iOS app's dimmed Swedebeat states on the class list (issue #932; docs/design/swedebeat.md,
// "The iOS app"): the Swedebeat line and a class from Swedebeat. Built only while the build setting
// is off. Nothing here sends anything: pressing the key or the row does nothing and shows nothing.
// The key and the row stay in the tab order (aria-disabled, not disabled), as the update spec's dimmed key.
import { el } from "../../../../web/src/room/dom.ts";
import type { ClassRow } from "./classes.ts";
import { NOT_AVAILABLE, SWEDEBEAT_LINE, swedebeatFacts } from "../swedebeat-off.ts";

const DETAIL_ID = "swedebeat-detail";

/** A key that looks and reads as dimmed, describes itself by [detail] and does nothing when pressed. */
function dimmed(cls: string, action: string, children: readonly HTMLElement[], detail?: string): HTMLButtonElement {
  const b = el("button", { class: `${cls} dim` }, children);
  b.type = "button";
  b.dataset.action = action;
  b.setAttribute("aria-disabled", "true");
  if (detail !== undefined) b.setAttribute("aria-describedby", detail);
  b.addEventListener("click", (e) => e.preventDefault());
  return b;
}

/** The Swedebeat line: hollow square, "Swedebeat", the message, and the dimmed key under them. Always shown. */
export function swedebeatLine(): HTMLElement {
  const state = el("span", { class: "sw-state", tier: "minor", lines: 1, text: SWEDEBEAT_LINE.state });
  const detail = el("span", { class: "sw-detail", tier: "minor", lines: 2, text: NOT_AVAILABLE });
  detail.id = DETAIL_ID;
  const k = dimmed("key full", "swedebeat_connect", [el("span", { class: "kl", tier: "minor", lines: 2, text: SWEDEBEAT_LINE.key })], DETAIL_ID);
  const box = el("div", { class: "swedebeat" }, [el("div", { class: "sw-words" }, [state, detail]), k]);
  box.setAttribute("role", "group");
  return box;
}

/**
 * A class from Swedebeat: listed, never started. The message sits on its own line under the source and
 * songs and is part of the row's name, so a screen reader reads it once (no aria-describedby here).
 */
export function swedebeatRow(c: ClassRow): HTMLButtonElement {
  const message = el("span", { class: "kh sw-msg", tier: "minor", lines: 2, text: NOT_AVAILABLE });
  const title = el("span", { class: "kl", tier: "minor", lines: 2, text: c.title });
  const facts = el("span", { class: "kh", tier: "label", lines: 1, text: swedebeatFacts(c.songs) });
  // Names of their own, as every row's parts have (instructor.ts); "off" is another row than the class
  // that opens, so that neither is drawn over the other with its press.
  const id = `class-${c.id}-off`;
  [title.id, facts.id, message.id] = [`${id}-title`, `${id}-facts`, `${id}-message`];
  const row = dimmed("key row", "open_class", [title, facts, message]);
  row.id = id;
  return row;
}
