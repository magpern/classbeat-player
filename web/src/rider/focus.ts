// Where the focus is when the rider page puts another page in place of the one shown. A field that
// is on both keeps it, with the caret at its end.

/** Puts `root` in place of what `host` shows. The page's live region stays where it is, never taken out. */
export function replacePage(host: HTMLElement, root: HTMLElement): void {
  const focused = document.activeElement instanceof HTMLInputElement ? document.activeElement.id : "";
  for (const old of [...host.childNodes]) if (!(old instanceof HTMLElement && old.id === "spoken")) old.remove();
  host.append(root);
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
