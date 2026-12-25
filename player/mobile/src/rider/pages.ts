// Rider mode's own pages (docs/design/app-rider-join.md): step 1 with the class code, step 2 as the
// rider page's join form with the mode tag and Back, and "Leave the class?". Text is only ever set
// with textContent: nothing the rider types becomes markup. The keys are the page's own actions;
// none sends a command or touches equipment.
import { shownWhileTyping } from "../../../../web/src/companion/core/codes.ts";
import type { Form } from "../../../../web/src/rider/core/join.ts";
import { fitsItself } from "../../../../web/src/rider/render/large-page.ts";
import { joinPage } from "../../../../web/src/rider/render/form.ts";
import type { FormHandlers } from "../../../../web/src/rider/render/form.ts";
import { refusedPage } from "../../../../web/src/rider/render/pages.ts";
import { plate } from "../../../../web/src/rider/render/parts.ts";
import type { UnsupportedWords } from "../../../../web/src/rider/render/sensors.ts";
import { el } from "../../../../web/src/room/dom.ts";
import { h1, key, modeTag, page, para } from "../modes/view.ts";
import { RIDER } from "../modes/words.ts";

export const LEAVE = {
  title: "Leave the class?",
  detail: "To join again, type the class code again.",
  leave: "Leave",
  keep: "Keep riding",
} as const;

/** The sensor sheet: the apps connect to no sensor yet (app-rider-join.md, "The sensor sheet in the apps"). */
export const NO_SENSORS: UnsupportedWords = { head: "This app cannot connect to a sensor yet", line: null };

/** What a form page shows, but for what is typed in its fields: while it is the same, nothing is drawn. */
export const formKey = (f: Form): string => JSON.stringify([f.code, f.errors, f.remember, f.remembered, f.storage, f.plate]);

export interface CodeHandlers {
  typed(text: string): void;
  continue(): void;
}

/** The class code field: capitals, the hyphen put in while typing, Enter as Continue. */
function codeField(f: Form, h: CodeHandlers): HTMLElement {
  const input = el("input", { class: "input", tier: "value" });
  input.id = "rider-code";
  input.type = "text";
  input.value = f.typed.code;
  input.placeholder = "XXXX-XXXX";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.enterKeyHint = "go";
  input.maxLength = 12;
  input.setAttribute("autocapitalize", "characters");
  input.addEventListener("input", () => {
    const shown = shownWhileTyping(input.value);
    if (shown !== input.value) input.value = shown;
    h.typed(input.value);
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter") return;
    ev.preventDefault();
    if (!ev.repeat) h.continue();
  });
  const lab = el("label", { class: "lab", tier: "label", lines: 2, text: "Class code" });
  lab.htmlFor = input.id;
  const error = f.errors.code;
  const box = el("div", { class: `field${error ? " err" : ""}` }, [lab, input]);
  if (error) {
    const line = el("div", { class: "err-line" }, [el("span", { tier: "label", lines: 4, text: error })]);
    line.id = "rider-code-error";
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", line.id);
    box.append(line);
  }
  return box;
}

/** Step 1: the mode tag, the code, Continue and the mode strip; a plate after an ending or a refused switch. */
export function codePage(f: Form, h: CodeHandlers, plates: readonly HTMLElement[], stripNav: HTMLElement): HTMLElement {
  const lead = [modeTag(RIDER.tag), h1(RIDER.title), ...plates, para(RIDER.hint)];
  const go = key("key main", "continue", "Continue", () => h.continue());
  return page(lead, [codeField(f, h), el("div", { class: "duo solo" }, [go]), stripNav], "page form");
}

/** The plate step 1 shows: a head and, when there is one, a line under it. */
export const notice = (head: string, detail: string): HTMLElement => plate(head, detail, true);

/**
 * Step 2: the rider page's join form with the mode tag first and Back beside Join (not while
 * joining, when "Leave" of `h` is the one key). Forget, while something is remembered, stays beside
 * Join as on the web page. `notice`: the plate while joining, after the status.
 */
export function detailsPage(f: Form, h: FormHandlers, back: () => void, notice: string | null = null): HTMLElement {
  const root = joinPage(f, h);
  root.querySelector(".lead")?.prepend(modeTag(RIDER.tag));
  if (notice !== null) root.querySelector(".lead")?.append(plate(notice, "", true));
  const duo = root.querySelector(".duo");
  if (duo && !f.busy) {
    const backKey = key("key", "cancel", "Back", back);
    const join = duo.querySelector('[data-action="join"]');
    const forget = duo.querySelector('[data-action="forget"]');
    if (join && forget) {
      // Three keys do not fit one row: Join the class, the main key, gets its own full line, with
      // Back and Forget side by side under it (app-rider-join.md, step 2 with remembered numbers).
      duo.replaceChildren(join, backKey, forget);
      duo.classList.add("trio");
    } else duo.prepend(backKey);
    duo.classList.remove("solo");
  }
  return root;
}

/** A screen reader says `line` after what it describes. */
function describe(what: Element | null, line: Element | null): void {
  if (!what || !line) return;
  line.id = "rider-line";
  what.setAttribute("aria-describedby", line.id);
}

/** "Could not join" and "No connection", with the mode tag first as on every page outside a class (A9). */
export function refusedWithTag(kind: "not_joined" | "no_connection", code: string | null, retry: () => void): HTMLElement {
  const root = refusedPage(kind, code, retry);
  root.querySelector(".lead")?.prepend(modeTag(RIDER.tag));
  describe(root.querySelector("h1"), root.querySelector("h1 + p"));
  return root;
}

/**
 * "Leave the class?": Leave, and Keep riding as the main key with the focus. A dialog to a screen
 * reader, so the question and its line are said before the key; it is inside `main`, which can have
 * no other role.
 */
export function leavePage(leave: () => void, keep: () => void): HTMLElement {
  const duo = el("div", { class: "duo" }, [key("key", "leave", LEAVE.leave, leave), key("key main", "keep_riding", LEAVE.keep, keep)]);
  const title = h1(LEAVE.title);
  const line = para(LEAVE.detail);
  title.id = "rider-title";
  const dialog = el("div", { class: "page" }, [el("div", { class: "lead" }, [title, line]), el("div", { class: "act" }, [duo])]);
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", title.id);
  describe(dialog, line);
  return el("main", {}, [fitsItself(dialog)]);
}
