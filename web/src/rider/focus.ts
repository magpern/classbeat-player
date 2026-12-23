// Where the focus is when the rider page puts another page in place of the one shown. A field that
// is on both keeps it, with the caret at its end.

/** Puts `root` in place of what `host` shows. */
export function replacePage(host: HTMLElement, root: HTMLElement): void {
  const focused = document.activeElement instanceof HTMLInputElement ? document.activeElement.id : "";
  host.replaceChildren(root);
  const again = focused ? document.getElementById(focused) : null;
  if (again instanceof HTMLInputElement) {
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  }
}

/** The focus on a heading or the class view, where a reader goes on from: no control, so no ring (sensors.css) and never reached by Tab. */
export function focusText(at: HTMLElement | null): void {
  if (!at) return;
  at.tabIndex = -1;
  at.focus();
}
