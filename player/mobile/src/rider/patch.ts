// Draws the same page again without starting it anew (docs/design/app-rider-join.md, "Keyboard,
// screen reader and focus"): what has not changed stays in the page, with its focus and its caret,
// and a plate that is still there is not announced a second time.
//
// Both trees come from the same builder, so elements that match are the same control or text at two
// moments. An element that stays keeps its first listeners: a page drawn through here has only
// listeners that read the state when they are called. Nothing here makes markup of a string.

// An id names one control through all its states; without one, what it is and does tells.
const role = (e: Element): string => (e.id !== "" ? `${e.tagName}#${e.id}` : [e.tagName, e.getAttribute("data-action"), e.getAttribute("role"), e.classList.item(0)].join("|"));

function same(a: Node, b: Node): boolean {
  if (a instanceof Element && b instanceof Element) return role(a) === role(b);
  return a.nodeType === b.nodeType && !(a instanceof Element) && !(b instanceof Element);
}

function attributes(old: Element, next: Element): void {
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name) && name !== "tabindex") old.removeAttribute(name);
  // A style is never written as an attribute: the pages' CSP refuses that. What has one is a page's own
  // fit to a larger text (web/src/rider/render/large-page.ts), which it works out again for itself.
  for (const { name, value } of [...next.attributes]) if (name !== "style" && old.getAttribute(name) !== value) old.setAttribute(name, value);
  if (old instanceof HTMLInputElement && next instanceof HTMLInputElement && old.value !== next.value) old.value = next.value;
}

/** Makes `old` what `next` is, in place. */
export function patch(old: Element, next: Element): void {
  attributes(old, next);
  const kept = [...old.childNodes];
  const children = [...next.childNodes];
  // Each new child takes the first old one that matches it, in order, so nothing kept is ever moved.
  let from = 0;
  const pairs = children.map((child) => {
    const at = kept.findIndex((k, i) => i >= from && same(k, child));
    if (at < 0) return { child, stays: null };
    from = at + 1;
    return { child, stays: kept[at]! };
  });
  const staying = new Set(pairs.map((p) => p.stays));
  for (const k of kept) if (!staying.has(k)) k.remove();
  let before: Node | null = old.firstChild;
  for (const { child, stays } of pairs) {
    if (!stays) {
      old.insertBefore(child, before);
      continue;
    }
    before = stays.nextSibling;
    if (stays instanceof Element) patch(stays, child as Element);
    else if (stays.nodeValue !== child.nodeValue) stays.nodeValue = child.nodeValue;
  }
}
