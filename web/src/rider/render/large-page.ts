// The rider's pages without the class, with the phone's text above its ordinary size (issue #1363;
// docs/design/rider.md, "Large text"). They are drawn at the phone's size and may scroll down. Only a
// text with a word too wide for its place is held by itself, in steps, never below its ordinary size.
// At 100 % only the keys of the sensors sheet are placed. The phone apps patch a page in place (player/mobile, rider/patch.ts), which
// takes off what is set here, so a page fits itself again after any change made to it.
import { STEPS } from "../../room/held-text.ts";
import { fitAgainOnTextSize } from "../../room/text-refit.ts";
import { breaksWord, lettersOf, wordsOver } from "./letters.ts";
import { PagePlace } from "./page-place.ts";

/** What a text must stay inside: a word that reaches past one of these is too wide. */
const PLACES = ".key, .plate, .dev, .dev .who, .field, .lead, .act";
/** Those whose texts stand under each other: one that is too wide there is no reason to hold another. */
const STACKS = ".plate, .field, .lead, .act";
const NAMES = ".dev .who > :first-child";

function innerWidth(place: HTMLElement): number {
  const s = getComputedStyle(place);
  const edges = [s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth].reduce((sum, v) => sum + parseFloat(v), 0);
  return place.getBoundingClientRect().width - edges;
}

/** Whether `e` reaches out of `place`: in a stack by itself, elsewhere with what stands beside it. */
function reachesOut(e: HTMLElement, place: HTMLElement): boolean {
  if (!place.matches(STACKS)) return place.scrollWidth > place.clientWidth + 1;
  return e.getBoundingClientRect().right > place.getBoundingClientRect().right + 1 || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1);
}

/** Whether a word of `e` is too wide for a place it is in, with what stands beside it there. */
function tooWide(e: HTMLElement): boolean {
  for (let place = e.parentElement?.closest<HTMLElement>(PLACES); place; place = place.parentElement?.closest<HTMLElement>(PLACES)) {
    if (reachesOut(e, place) || wordsOver(e, innerWidth(place)) > 0.1) return true;
  }
  return false;
}

/** Draws `e` at `step` times its ordinary size. A size set here is enlarged with the phone's text. */
function draw(e: HTMLElement, step: number, scale: number): void {
  e.style.removeProperty("font-size");
  e.style.fontSize = `${(parseFloat(getComputedStyle(e).fontSize) * step) / scale / scale}px`;
}

/** The names of the sensors sheet's devices. */
const namesOf = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(NAMES)];
/** Whether a word of a device's name breaks that has room on a line of the device's whole width. */
const nameBreaks = (name: HTMLElement, grown: number): boolean => breaksWord(name, innerWidth(name.closest<HTMLElement>(".dev")!), grown);
/** Every device's key under its name, or beside it. */
const keysUnder = (root: HTMLElement, on: boolean): void => void root.querySelector(".devs")?.classList.toggle("under", on);

/** The sensors sheet at the ordinary size. By the names alone, so that no key moves when a sensor is lost. */
function placeKeys(root: HTMLElement): void {
  keysUnder(root, false);
  keysUnder(root, namesOf(root).some((e) => nameBreaks(e, 1)));
}

function fitPage(root: HTMLElement, scale: number): void {
  const steps = STEPS.filter((s) => s < scale);
  // The devices of the sensors sheet: their keys go under the names, where a name would show less or break, or a word of its state is too wide.
  const names = namesOf(root);
  const row = [...root.querySelectorAll<HTMLElement>(".dev [data-tier]")];
  for (const e of row) draw(e, 1, scale);
  const ordinary = names.map((e) => [lettersOf(e), parseFloat(getComputedStyle(e).fontSize)] as const);
  for (const e of row) e.style.removeProperty("font-size");
  root.classList.add("large");
  root.style.setProperty("--text-scale", String(scale));
  const less = (e: HTMLElement, i: number): boolean => lettersOf(e) < ordinary[i][0] || nameBreaks(e, parseFloat(getComputedStyle(e).fontSize) / ordinary[i][1]);
  root.classList.add("whole");
  if (names.some(less) || [...root.querySelectorAll<HTMLElement>(".dev .st")].some(tooWide)) keysUnder(root, true);
  for (const [i, e] of names.entries()) for (const step of steps) if (less(e, i)) draw(e, step, scale);
  for (const e of root.querySelectorAll<HTMLElement>("[data-tier]:not(input)")) {
    if (names.includes(e)) continue;
    for (const step of steps) if (tooWide(e)) draw(e, step, scale);
  }
  root.classList.remove("whole");
}

function release(root: HTMLElement): void {
  root.classList.remove("large", "whole");
  root.style.removeProperty("--text-scale");
  keysUnder(root, false);
  for (const e of root.querySelectorAll<HTMLElement>("[data-tier]")) e.style.removeProperty("font-size");
}

/**
 * Fits `root` now that it is on the page, and again when the text size, the window, a font or the
 * page itself changes. What it sets up watches this page alone, and is gone with it.
 */
export function fitsItself(root: HTMLElement): HTMLElement {
  if (typeof ResizeObserver !== "function") return root;
  let [width, scale] = [0, 1];
  const place = new PagePlace(root, () => width === root.clientWidth && scale === size.scale());
  const fit = (): void => {
    if (!root.isConnected) return;
    place.hold();
    size.fitted();
    const was = [width, scale];
    [width, scale] = [root.clientWidth, size.scale()];
    if (scale > 1 || root.classList.contains("large")) release(root);
    if (scale > 1) fitPage(root, scale);
    else placeKeys(root);
    // The sensors sheet is fitted at every text size, so it keeps its place at every one.
    if (scale > 1 || root.querySelector(".devs")) place.restore(was[0] > 0 && (width !== was[0] || scale !== was[1]));
    else place.release();
    changes.takeRecords();
  };
  const size = fitAgainOnTextSize(root, fit);
  // Its unseen space goes first: the page's text ends with its own words.
  root.prepend(root.lastElementChild!);
  const changes = new MutationObserver(fit);
  changes.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style"] });
  let first = true;
  new ResizeObserver(() => {
    if (root.clientWidth !== width) fit();
    if (first) void document.fonts.ready.then(fit);
    first = false;
  }).observe(root);
  return root;
}
