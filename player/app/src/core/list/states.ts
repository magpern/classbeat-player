// Which state the class list is in and the words for it (docs/design/class-list.md, "States").
// Pure. The body is chosen in this order: (0) the cache cannot be read, (1) it is being wiped,
// (2) pairing is in progress, (3) not paired, (4) paired. Sentence case, no full stop on a status
// line or a button; the notices from the pairing keep theirs, verbatim.
import { clockText } from "../format.ts";
import { NOTICE_TEXT } from "../pairing/view.ts";
import type { PairingView } from "../pairing/view.ts";
import { SYNC_EVERY_MS } from "../sync/backoff-policy.ts";
import type { LastSync } from "./last-result.ts";
import type { ListView } from "./view.ts";

export type Marker = "ok" | "work" | "away";
export type ButtonId = "pair" | "pair-again" | "cancel" | "reopen" | "open-file" | "close" | MixButtonId | FilesButtonId;
/** The music files keys (core/list/files-screen.ts). */
export type FilesButtonId = "files-find" | "files-show" | "files-back";
/** The Swedebeat keys (core/mix/list-model.ts). */
export type MixButtonId = "mix-connect" | "mix-submit" | "mix-cancel" | "mix-sign-out" | "mix-sign-out-yes" | "mix-keep";

export interface Button {
  readonly id: ButtonId;
  readonly label: string;
  /** The shortcut shown beside the label ("Esc", "Ctrl+O"), or null. */
  readonly key: string | null;
  readonly primary: boolean;
  /** Shown but not usable now (dashed, grey): a search runs. */
  readonly held?: boolean;
}
export interface StatusLine {
  readonly marker: Marker;
  readonly text: string;
  readonly detail: string | null;
  /** Another detail whose height this line's detail keeps as well, so that a sync moves nothing. */
  readonly holds?: string;
  /** The line keeps its place and shows nothing; a screen reader skips it. */
  readonly blank?: true;
}
/** A white plate with black text: the states that need the instructor. */
export interface Plate {
  readonly headline: string;
  readonly detail: string | null;
  readonly lines: readonly string[];
  readonly button: Button | null;
}
export interface Step {
  readonly text: string;
  readonly url: string | null;
}
/** A panel that takes the list's place. */
export interface Panel {
  readonly kind: string;
  readonly heading: string;
  readonly text: string | null;
  readonly label: string | null;
  readonly code: string | null;
  readonly steps: readonly Step[];
  readonly note: string | null;
  readonly buttons: readonly Button[];
}
/** What the state decides: the status line or plate, and a panel when the state takes the whole body. */
export interface Head {
  readonly status: StatusLine | null;
  readonly plate: Plate | null;
  readonly panel: Panel | null;
  /** The header's count is shown. */
  readonly counted: boolean;
  /** "List incomplete" under the status line or the plate, where the status keeps its own words. */
  readonly second: StatusLine | null;
  /** What a screen reader says for the list incomplete, where the screen shows it; else null. */
  readonly say: Say | null;
}
/** `first`: when the state starts. `again`: at a later change of the status, while the state lasts ("" says nothing). */
export interface Say {
  readonly first: string;
  readonly again: string;
}

export const INCOMPLETE = "List incomplete";
/** A write to the disk failed: the sync tries again by itself (core/sync/sync-model.ts). The same with and without a class listed. */
export const UNSAVED_DETAIL = "The classes could not be saved on this computer. Trying again later.";
const INCOMPLETE_ROWS = "Not every class could be loaded.";
/** "The classes shown still play." and the like, only when every listed row can be started ("Classes that still play"). */
const stillPlay = (all: boolean, words: string): string => (all ? ` ${words}` : "");
const INCOMPLETE_SAY = `${INCOMPLETE}. ${INCOMPLETE_ROWS}`;

export const LASTING_HEADLINE = "The saved classes cannot be reached";
export const LASTING_TEXT = "They are still on this computer, but the player cannot reach them. Restart the app; if it keeps happening, reinstall it.";
const PASSING_TEXT = "They are still on this computer. Trying again soon. You can still open a class file.";
const MINUTES = SYNC_EVERY_MS / 60_000;

export const OPEN_FILE: Button = { id: "open-file", label: "Open a class file…", key: "Ctrl+O", primary: false };
const PAIR: Button = { id: "pair", label: "Pair this computer", key: null, primary: true };
const CANCEL: Button = { id: "cancel", label: "Cancel", key: "Esc", primary: false };

const panel = (kind: string, heading: string, p: Partial<Omit<Panel, "kind" | "heading">> = {}): Panel => ({ kind, heading, text: null, label: null, code: null, steps: [], note: null, buttons: [], ...p });
const line = (marker: StatusLine["marker"], text: string, detail: string | null = null): StatusLine => ({ marker, text, detail });
const plate = (headline: string, detail: string | null, button: Button | null = null): Plate => ({ headline, detail, lines: [], button });
const paired = (p: Extract<PairingView, { state: "paired" }>): string => `Paired as ${p.email}${p.deviceName === null ? "" : `, “${p.deviceName}”`}`;

function whilePairing(p: Extract<PairingView, { state: "starting" | "waiting" }>): Head {
  if (p.state === "starting") {
    return { status: line("work", "Asking the server for a code…", "This takes a few seconds"), plate: null, counted: false, second: null, say: null, panel: panel("pairing-start", "Pairing this computer", { buttons: [CANCEL] }) };
  }
  const steps: Step[] = [{ text: "Open", url: p.page }, { text: "Sign in and type the code", url: null }, { text: "Confirm only if this computer shows the same code", url: null }];
  const buttons: Button[] = [{ id: "reopen", label: "Open the page again", key: null, primary: false }, CANCEL];
  return {
    status: line("work", "Waiting for the code to be confirmed on the website", "The pairing page was opened in your browser"),
    plate: null,
    counted: false,
    second: null,
    say: null,
    panel: panel("pairing", "", { label: "Your code", code: p.userCode, steps, note: `The code runs out in ${clockText(p.secondsLeft * 1000)}`, buttons }),
  };
}

function notPaired(message: string | null): Head {
  if (message === null) {
    return { status: line("away", "Not paired", "Your classes are on the player website. Pair this computer to bring them here."), plate: null, counted: false, second: null, say: null, panel: panel("not-paired", "No classes on this computer", { text: "Pair this computer with your account, or open a class file from disk.", buttons: [PAIR] }) };
  }
  const removed = message === NOTICE_TEXT.revoked_on_site || message === NOTICE_TEXT.unpaired;
  return { status: null, plate: plate(message, removed ? "The classes saved here were removed." : null), counted: false, second: null, say: null, panel: panel("revoked", "Pair this computer to get your classes", { text: "You can still open a class file from disk.", buttons: [PAIR] }) };
}

/** The listed rows: none, or some, and whether every one of them can be started (a class that needs a newer player cannot). */
interface Listed {
  readonly shown: boolean;
  readonly all: boolean;
}
const listedOf = (rows: ListView["rows"]): Listed => ({ shown: rows.length > 0, all: rows.every((r) => r.source !== "unknown") });

/** The plate that ran out: the sentence about saved classes only where a class is listed ("A pairing that ran out"). */
function expiredDetail({ shown, all }: Listed, incomplete: boolean): string {
  if (shown) return `Pair again to get new and changed classes.${stillPlay(all, "Saved classes still play.")}`;
  return incomplete ? "Pair again to get your classes." : "Pair again to get your classes. No classes are saved on this computer.";
}
/** Offline: with no class listed the first sentence changes ("Saved classes in a status line"). */
function offlineDetail(shown: boolean, incomplete: boolean): string {
  if (shown) return "Showing the classes saved on this computer. Trying again later.";
  return incomplete ? "Trying again later." : "No classes are saved on this computer. Trying again later.";
}

/** The status line a sync's result is shown with. */
function resultLine(p: Extract<PairingView, { state: "paired" }>, v: ListView, { status, unsaved }: LastSync): StatusLine {
  const listed = listedOf(v.rows);
  const { incomplete } = v.sync;
  switch (status) {
    case "synced":
      if (!incomplete) return line("ok", "Up to date", paired(p));
      return line("away", INCOMPLETE, listed.shown ? `${INCOMPLETE_ROWS}${stillPlay(listed.all, "The classes shown still play.")}` : paired(p));
    case "offline":
      return line("away", "Offline", offlineDetail(listed.shown, incomplete));
    case "waiting":
      return line("away", "Sync is waiting", unsaved ? UNSAVED_DETAIL : `The server is busy or not answering well. Trying again later.${listed.shown ? stillPlay(listed.all, "Saved classes still play.") : ""}`);
  }
}

const holding = (l: StatusLine, detail: string | null): StatusLine => (detail === null || detail === l.detail ? l : { ...l, holds: detail });

/**
 * The status of a paired computer. With the list incomplete (core/sync/view.ts) the words follow "A
 * list that is incomplete" in the design: one answer for each status. A sync that starts or ends moves
 * nothing ("A sync moves nothing"): with rows the second line keeps its place in every status while
 * the list is incomplete, and a status line keeps the height of the line it takes the place of.
 */
function whilePaired(p: Extract<PairingView, { state: "paired" }>, v: ListView): Head {
  const listed = listedOf(v.rows);
  const { shown } = listed;
  const { incomplete, status, unsaved } = v.sync;
  const rowsLine: StatusLine = { marker: "away", text: INCOMPLETE, detail: `${INCOMPLETE_ROWS}${stillPlay(listed.all, "The classes shown still play.")}` };
  const second = incomplete && shown ? rowsLine : null;
  const say = (words: string): Say | null => (incomplete ? { first: `${words}. ${INCOMPLETE_SAY}`, again: words } : null);
  const body = (statusLine: StatusLine | null, pl: Plate | null = null, said: Say | null = null): Head => ({ status: statusLine, plate: pl, panel: null, counted: true, second, say: said });
  if (p.pairAgain || status === "expired") {
    const headline = `The pairing with ${p.email} has run out`;
    return body(null, plate(headline, expiredDetail(listed, incomplete), { id: "pair-again", label: "Pair again", key: null, primary: false }), say(headline));
  }
  if (status === "synced" || status === "offline" || status === "waiting") {
    // With no row every line is at least as tall as "Paired as …", which "Syncing" says.
    const result = holding(resultLine(p, v, { status, unsaved }), shown ? null : paired(p));
    if (status !== "synced") return body(result, null, say(result.text));
    if (!incomplete) return body(result);
    return { ...body(result), second: second === null ? null : { ...second, blank: true }, say: { first: INCOMPLETE_SAY, again: "" } };
  }
  // Syncing; also the moment between the pairing and sync's first run.
  const before = status === "syncing" ? v.lastSync : null;
  // A first sync has no line before it: it keeps the height of the one it is expected to end in.
  const beside = resultLine(p, v, before ?? { status: "synced", unsaved: false }).detail;
  const syncing = holding(line("work", "Syncing", shown ? "Checking for new and changed classes" : paired(p)), beside);
  // With no row, a sync over an incomplete list says both, the list first.
  const said = incomplete && !shown ? { first: `${INCOMPLETE_SAY} Syncing.`, again: "Syncing" } : say("Syncing");
  return { ...body(syncing, null, said), counted: shown || incomplete || before !== null };
}

/** The panel "No classes yet"; it says the list checks again only while the status is "synced", the one status that asks every 5 minutes. */
export const noClasses = (status: ListView["sync"]["status"]): Panel =>
  panel("empty", "No classes yet", { text: `Classes you send to the player appear here.${status === "synced" ? ` The list checks again every ${MINUTES} minutes.` : ""}`, buttons: [OPEN_FILE] });
/** The list has no row and a class could not be loaded: not "No classes yet", which is for a list that is complete. */
export const INCOMPLETE_EMPTY = panel("incomplete", "The class list is incomplete", { text: "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly.", buttons: [OPEN_FILE] });
export const FIRST_SYNC = panel("first-sync", "Getting your classes", { text: "They will appear here as they arrive." });
export const NO_MATCH = (text: string): Panel => panel("no-match", `No class matches “${text}”`, { text: "Check the spelling, or press Esc to clear the filter." });

export function headOf(v: ListView): Head {
  const { sync, pairing } = v;
  if (sync.status === "unavailable") {
    const lasting = sync.unavailable === "lasting";
    return {
      status: null,
      plate: lasting ? plate(LASTING_HEADLINE, LASTING_TEXT) : plate("The saved classes could not be read", PASSING_TEXT),
      counted: false,
      second: null,
      say: null,
      panel: panel("unavailable", "Classes not available", { text: "Nothing was deleted. If this stays, restart the player or check the computer’s disk." }),
    };
  }
  if (sync.wiping) {
    return { status: line("work", "Clearing the saved classes", "This computer was unpaired. The classes saved here are being removed."), plate: null, counted: false, second: null, say: null, panel: panel("wiping", "One moment", { text: "Nothing can start until this is done. You can still open a class file." }) };
  }
  if (pairing.state === "starting" || pairing.state === "waiting") return whilePairing(pairing);
  if (pairing.state === "unpaired") return notPaired(pairing.message);
  return whilePaired(pairing, v);
}
