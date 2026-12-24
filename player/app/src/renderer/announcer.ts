// A page's one live region and what has been told of it: the edge of core/announce/board.ts. The
// region is in the page's HTML from the start; only its text is written.
import { say } from "../../../../web/src/announce/region.ts";
import { drawn, dropped, EMPTY_BOARD, look, muted } from "../core/announce/board.ts";
import type { Board, Notice } from "../core/announce/board.ts";

const LOOK_MS = 250;

export interface Announcer {
  drawn(area: string, notices: readonly Notice[], quiet?: boolean): void;
  drop(area: string): void;
  /** The areas out of sight (board.ts, `muted`). */
  mute(areas: readonly string[]): void;
  /** Hears the words each time they are written to the region. */
  onWritten(listener: (words: string) => void): void;
}

let announcer: Announcer | null = null;

/** The one of this page. On a page with no region (the phone's room screen) it says nothing. */
export function pageAnnouncer(): Announcer {
  if (announcer) return announcer;
  const region = document.getElementById("spoken");
  let board: Board = EMPTY_BOARD;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const written: ((words: string) => void)[] = [];
  // It looks again only while words are in the region: nothing waits for one that is empty.
  const update = (): void => {
    const r = look(board, performance.now());
    board = r.board;
    if (!region) return;
    if (r.words !== null) say(region, r.words);
    if (r.words) for (const l of written) l(r.words);
    if (timer === null && region.textContent !== "")
      timer = setTimeout(() => {
        timer = null;
        update();
      }, LOOK_MS);
  };
  announcer = {
    onWritten(listener) {
      written.push(listener);
    },
    drawn(area, notices, quiet) {
      board = drawn(board, area, notices, quiet);
      update();
    },
    mute(areas) {
      board = muted(board, areas);
      update();
    },
    drop(area) {
      board = dropped(board, area);
      update();
    },
  };
  return announcer;
}
