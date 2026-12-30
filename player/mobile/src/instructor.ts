// Instructor mode's start page, instructor.html (docs/design/app-modes.md): the mode tag, the class
// list and the mode strip. Only the InstructorMode plugin is on the bridge while this page shows.
// The list is the one native code keeps (issue #631): it holds the device token and makes every
// backend call; the page only asks by intent. A class opens the room screen with its id,
// room.html?id=<id> (issue #871); End and Back there return here. A class that did not open comes
// back here with a closed name in the fragment, and its plate shows above the list (room/plate-words.ts).
import "../../../web/src/design/tokens.css";
import "../../../web/src/companion/companion.css";
import "../../../web/src/rider/rider.css";
import "./modes/app.css";
import { el } from "../../../web/src/room/dom.ts";
import { pageAnnouncer } from "../../app/src/renderer/announcer.ts";
import { PressGuard } from "../../../web/src/rider/press-guard.ts";
import { patch } from "./rider/patch.ts";
import { keepingPlace, reordered } from "./modes/list-place.ts";
import { PressHold } from "./modes/press-hold.ts";
import { listNotices } from "./modes/spoken.ts";
import { instructorMode, platformName } from "./modes/bridge.ts";
import { buildSetting, refused, swedebeatOff } from "./swedebeat-off.ts";
import { maySyncAgain } from "./modes/sync-again.ts";
import { swedebeatLine, swedebeatRow } from "./modes/swedebeat-view.ts";
import { type ClassList, NOT_UPDATED, PAIR_AGAIN, parseClassList, plateDetail, STATUS_WORDS, statusView, UNPAIR } from "./modes/classes.ts";
import { page, h1, key, modeTag, plate, strip } from "./modes/view.ts";
import { INSTRUCTOR } from "./modes/words.ts";
import { roomFor } from "./room/address.ts";
import { plateFor } from "./room/plate-words.ts";

const native = instructorMode();
const heard = pageAnnouncer();
let busy = false;
// A press does what the key said when it began, or nothing, and the list is not drawn under it.
new PressGuard(document);
const press = new PressHold();

const line = el("span", { class: "ok", tier: "label", lines: 2, text: STATUS_WORDS.syncing.line });
// "Unpair this phone" has its own line under the status words, small and plain, so that it stays where it is
// when they change and never reads as a class. It only asks: the native "Unpair this phone?" question decides.
const unpairKey = key("key quiet", "unpair", UNPAIR, () => void once(() => native.unpair()));
const status = el("div", { class: "status" }, [line, unpairKey]);
// The incomplete-list detail line, under the status row (and under a plate).
const detailLine = el("p", { class: "small detail unsaid" }, [el("span", { tier: "label", lines: 6 })]);
const rows = el("div", { class: "rows" }, []);
let shownRows: ClassList["classes"] = [];
let shownPlate: { readonly words: string; readonly box: HTMLElement } | null = null;
const s = strip(INSTRUCTOR.key, () => void once(() => native.askRiderMode()));
// The iOS app with Swedebeat off (issue #932): the dimmed line under the sync status, always, and
// a class from Swedebeat listed but never opened. Any other build is unchanged.
const off = swedebeatOff(platformName(), buildSetting());
const swedebeat = off ? [swedebeatLine()] : [];
document.body.append(page([modeTag(INSTRUCTOR.tag), h1(INSTRUCTOR.title), status, ...swedebeat], [rows, s.nav]));

// The class that did not open, once: the fragment goes, so a reload shows the list alone.
const notOpened = plateFor(window.location.hash);
if (notOpened !== null) {
  status.after(plate(notOpened.head, notOpened.detail));
  history.replaceState(null, "", window.location.pathname);
  // It answers the press that brought the page, so it is said although the page opens on it. The region
  // is empty at the opening; the words come two frames later, when a screen reader has it.
  heard.drawn("opened", []);
  const said = listNotices("", notOpened, null);
  requestAnimationFrame(() => requestAnimationFrame(() => heard.drawn("opened", said)));
}

// Its place from the start; a plate that comes goes between the two.
status.after(detailLine);

/** When this page last asked for a sync, and how many of those are not answered yet. */
let asked = 0;
let unanswered = 0;

/** Syncs now. Asked before the list is read, so that the read already says "Syncing"; its answer is the list. */
function sync(): void {
  asked = Date.now();
  unanswered += 1;
  void native.syncNow().then(show, () => undefined).finally(() => (unanswered -= 1));
}

/** Reads the saved list; it replaces what is shown. */
function read(): void {
  void native.listClasses().then(show, () => undefined);
}

sync();
read();
// The app is back at the front, from another app or a locked screen. A class plays on the room page,
// where this script does not run, so this never syncs while one does.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (maySyncAgain(Date.now(), asked, unanswered)) sync();
  read();
});

function show(reply: unknown): void {
  const list = parseClassList(reply);
  if (list === null) return;
  draw(list);
}

// What stands above the rows of the list last drawn: the status words, a plate and the detail line.
let shownAbove = "";

function draw(list: ClassList): void {
  const above = JSON.stringify([statusView(list, off), plateDetail(list, off)]);
  const moves = reordered(shownRows.map((c) => c.id), list.classes.map((c) => c.id));
  // A large list scrolled down keeps its place itself when only its rows change (large-page.ts), a
  // finger on it or not. Any other drawing waits for a press under way, which it would move.
  const kept = scrollY > 0 && rows.closest(".large") !== null && above === shownAbove && !moves;
  // Only the newest list is drawn: one held back is let go of when a newer one is drawn under the press.
  if (kept) press.drop();
  else if (press.holds(() => draw(list))) return;
  shownAbove = above;
  if (moves) keepingPlace(rows, () => render(list));
  else render(list);
}

function render(list: ClassList): void {
  const words = STATUS_WORDS[list.status];
  const detail = plateDetail(list, off);
  const view = statusView(list, off);
  // A plate carries the same words as its head, so the line says nothing and the plate stands alone.
  line.className = view.away ? "away" : "ok";
  write(line, line, detail === null ? view.line : "");
  const plateWords = detail === null ? null : `${words.line}\n${detail}`;
  // The same plate stays where it is: put in anew, a screen reader would say it again.
  if (plateWords !== (shownPlate?.words ?? null)) {
    shownPlate?.box.remove();
    shownPlate = plateWords === null ? null : { words: plateWords, box: plate(words.line, detail!) };
    if (shownPlate !== null) {
      // The question "Pair again" opens is native; on success the list is synced and read anew.
      if (list.status === "expired") shownPlate.box.append(key("key", "pair_again", PAIR_AGAIN, () => void once(() => native.pairAgain())));
      status.after(shownPlate.box);
    }
    (shownPlate?.box ?? status).after(detailLine);
  }
  write(detailLine, detailLine.firstElementChild!, view.detail ?? "");
  // The first list drawn is what the page opens on: nothing of it is said.
  heard.drawn("list", listNotices(detail === null ? view.line : "", detail === null ? null : { head: words.line, detail }, view.detail));
  // The same rows stay too, with the focus and the place they have.
  if (JSON.stringify(list.classes) === JSON.stringify(shownRows)) return;
  shownRows = list.classes;
  // Row by row, by its class: a row that stays is the same one, so a scrolled page keeps its place on it.
  patch(rows, el("div", { class: "rows" }, list.classes.map((c) => (refused(off, c.source) ? swedebeatRow(c) : classRow(c)))));
}

/** A class as its key. Every part has a name of its own: titles and facts repeat from class to class. */
function classRow(c: ClassList["classes"][number]): HTMLButtonElement {
  const part = (name: string, tier: "minor" | "label", lines: number, text: string): HTMLElement => {
    const span = el("span", { class: name === "title" ? "kl" : "kh", tier, lines, text });
    span.id = `class-${c.id}-${name}`;
    return span;
  };
  const row = key("key row", "open_class", c.title, () => window.location.assign(roomFor(c.id)), [
    part("title", "minor", 2, c.title),
    part("facts", "label", c.needsNewer === true ? 3 : 1, c.facts),
    ...(c.notUpdated === true ? [part("old", "label", 3, NOT_UPDATED)] : []),
  ]);
  row.id = `class-${c.id}`;
  return row;
}

/** Words in their place; with none it takes no place. */
function write(region: Element, at: Element, words: string): void {
  region.classList.toggle("unsaid", words === "");
  if (at.textContent !== words) at.textContent = words;
}

/** One native question at a time: a switch replaces this page, any other end leaves it as it was. */
async function once(ask: () => Promise<unknown>): Promise<void> {
  if (busy) return;
  busy = true;
  let answer: unknown = null;
  try {
    answer = await ask();
  } catch {
    // Refused: nothing changed.
  } finally {
    busy = false;
  }
  // After pairing again the last sync's word is the old pairing's, and another account's list starts
  // empty (issue #1132), so a sync is asked for first. The list is read anew after any question.
  if ((answer as { result?: unknown } | null)?.result === "paired") sync();
  read();
}
