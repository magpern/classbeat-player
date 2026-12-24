// The bodies that take the class list's place (docs/design/class-list.md): a panel, the missing
// songs of a local class and the Swedebeat form. Each is rebuilt only when what it shows changed,
// and gets the focus when it arrives.
import type { Screen } from "../core/list/screen.ts";
import { filesPanelEl } from "./files-paint.ts";
import { panelEl } from "./list-paint.ts";
import type { Act } from "./list-paint.ts";
import { mixFormEl } from "./mix-paint.ts";

/** What is on the page now: the body's kind, and the signature of one that is not the list. */
export interface ShownBody {
  body: string;
  panel: string;
}

export function bodyPainter(slot: (id: string) => HTMLElement, act: Act, shown: ShownBody, restoreFocus: (body: HTMLElement, list: null) => void): (body: Exclude<Screen["body"], { kind: "list" }>) => void {
  function paintPanel(panel: Extract<Screen["body"], { kind: "panel" }>["panel"]): void {
    const sig = JSON.stringify(panel);
    if (shown.body === "panel" && sig === shown.panel) return;
    shown.body = "panel";
    shown.panel = sig;
    slot("body").replaceChildren(panelEl(panel, act));
    // With no list, the primary button of the panel takes the focus, unless the instructor is typing.
    if (document.activeElement === document.body || document.activeElement === null) (slot("body").querySelector("button.primary, button") as HTMLElement | null)?.focus();
  }

  function paintFilesList(list: Extract<Screen["body"], { kind: "files-list" }>["list"]): void {
    const sig = JSON.stringify(list);
    const wasOpen = shown.body === "files-list";
    if (wasOpen && sig === shown.panel) return;
    shown.body = "files-list";
    shown.panel = sig;
    slot("body").replaceChildren(filesPanelEl(list, act));
    if (!wasOpen) (slot("body").querySelector("button.primary") as HTMLElement | null)?.focus();
    restoreFocus(slot("body"), null);
  }

  function paintForm(form: Extract<Screen["body"], { kind: "mix-form" }>["form"]): void {
    const sig = JSON.stringify(form);
    if (shown.body === "mix-form" && sig === shown.panel) return;
    shown.body = "mix-form";
    shown.panel = sig;
    slot("body").replaceChildren(mixFormEl(form, act));
    // The first field has the focus.
    (slot("body").querySelector("input") as HTMLElement | null)?.focus();
  }

  return (body) => {
    if (body.kind === "panel") paintPanel(body.panel);
    else if (body.kind === "files-list") paintFilesList(body.list);
    else paintForm(body.form);
  };
}
