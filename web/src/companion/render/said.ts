// What a screen reader is told (issue #1286). A live region is read when it comes into the page, so
// a part drawn again for something beside it keeps the node of words that have not changed: the node
// stays where it is and everything around it is replaced. An announcement's `id` holds its words and
// what they are said of, so the same words about something new come in a new node.

/** Makes `node` a live region that says `id` once. */
export function announce(node: HTMLElement, role: "status" | "alert", id: string): HTMLElement {
  node.setAttribute("role", role);
  node.dataset.said = id;
  return node;
}

/**
 * Turns `old` into `next` around the announcement both hold, which is neither moved nor written.
 * False when they share none: the caller then puts `next` in `old`'s place.
 */
export function keepSaid(old: Element, next: Element): boolean {
  const kept = old.querySelector<HTMLElement>("[data-said]");
  const twin = next.querySelector<HTMLElement>("[data-said]");
  if (!kept || !twin || kept.dataset.said !== twin.dataset.said) return false;
  // The way up from the announcement, in both: the same depth and the same elements, or no patch.
  const path: [Element, Element][] = [];
  let a: Element | null = kept;
  let b: Element | null = twin;
  while (a && b && a !== old && b !== next) {
    a = a.parentElement;
    b = b.parentElement;
    if (!a || !b || a.tagName !== b.tagName) return false;
    path.push([a, b]);
  }
  if (a !== old || b !== next) return false;
  let keep: Element = kept;
  let stand: Element = twin;
  for (const [parent, from] of path) {
    for (const n of [...parent.childNodes]) if (n !== keep) n.remove();
    const all = [...from.childNodes];
    const at = all.indexOf(stand);
    keep.before(...all.slice(0, at));
    keep.after(...all.slice(at + 1));
    parent.className = from.className;
    keep = parent;
    stand = from;
  }
  return true;
}
