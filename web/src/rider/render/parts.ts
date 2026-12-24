// Small pieces the rider's pages share, built as the companion's (docs/design/rider.md, "Wording").
// Every key is one of the page's own actions (check R5): none sends a command or touches equipment.
import { el } from "../../room/dom.ts";

export type PageAction = "join" | "forget" | "remember" | "my_numbers" | "done" | "retry" | "leave" | "sensors" | "sensors_add" | "reconnect_sensor" | "disconnect_sensor";

export function pageKey(action: PageAction, label: string, o: { main?: boolean; dis?: boolean; full?: boolean } = {}, onPress?: () => void): HTMLButtonElement {
  const cls = ["key", o.full !== false && "full", o.main && "main", o.dis && "dis"].filter(Boolean).join(" ");
  const b = el("button", { class: cls }, [el("span", { class: "kl", tier: "minor", lines: 2, text: label })]);
  b.type = "button";
  b.dataset.action = action;
  if (o.dis) b.setAttribute("aria-disabled", "true");
  // A click that was prevented is no press (press-guard.ts).
  if (onPress) b.addEventListener("click", (e) => void (e.defaultPrevented || onPress()));
  return b;
}

/** Writes `text` where it is new, so what has not changed is not told again. */
export function rewrite(at: Element | null, text: string): void {
  if (at && at.textContent !== text) at.textContent = text;
}

/** Changes what a key says and is for in its place: it stays the same control, with its focus. */
export function rename(k: HTMLButtonElement, action: PageAction, label: string, dis = false): void {
  k.dataset.action = action;
  k.classList.toggle("dis", dis);
  if (dis) k.setAttribute("aria-disabled", "true");
  else k.removeAttribute("aria-disabled");
  rewrite(k.querySelector(".kl"), label);
}

/** A number and its unit stay on one line at larger text ("20 min"; rider.css); at the ordinary size a page's lines break where they did. */
export const unitsInOne = (text: string): (string | Node)[] =>
  text.split(/((?:\d+:)?\d+ (?:min|ridden|letters|characters)\b)/).filter(Boolean).map((part) => (/^[\d:]+ \w+$/.test(part) ? el("span", { class: "in-one", text: part }) : part));

/** "Leave", last on its page: only where the page is given a handler for it, as the phone apps' is (app-rider-join.md, "Leaving"). */
export const leaveKey = (leave: () => void): HTMLButtonElement => pageKey("leave", "Leave", {}, leave);

export const h1 = (text: string, lines = 2): HTMLElement => el("h1", {}, [el("span", { tier: "value", lines, text })]);

export const para = (text: string, small = false): HTMLElement => el("p", small ? { class: "small" } : {}, [el("span", { tier: small ? "label" : "minor", lines: 6, text })]);

/**
 * `quiet`: the browser page, whose one live region says it (core/spoken.ts). The phone apps, which
 * have no such region, leave it an alert.
 */
export function plate(head: string, detail = "", quiet = false): HTMLElement {
  const dt = detail ? [el("span", { class: "dt", tier: "label", lines: 4, text: detail })] : [];
  const p = el("div", { class: "plate" }, [el("span", { class: "h", tier: "minor", lines: 2, text: head }), ...dt]);
  if (!quiet) p.setAttribute("role", "alert");
  return p;
}
