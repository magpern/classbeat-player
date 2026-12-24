// What the class list window gets, and what Start does. The rows come from class sync's `list()`,
// read again only after sync says something the list shows has changed (never on each paint). The
// snapshot of the class being played is kept here, in memory only, so that a class whose cached
// copy is removed, damaged or unreadable under it stays on the list until it ends. Nothing here logs, and nothing but
// the fields of `ListView` goes to the window.
import type { Snapshot } from "../../core/snapshot.ts";
import { lastSync } from "../../core/list/last-result.ts";
import type { LastSync } from "../../core/list/last-result.ts";
import { listRows, snapshotOf } from "../../core/list/rows.ts";
import type { RowSnapshot } from "../../core/list/rows.ts";
import type { ClassRow } from "../../core/sync/class-list.ts";
import type { FileErrorView, ListView } from "../../core/list/view.ts";
import type { MixView } from "../../core/mix/view.ts";
import type { FilesPort } from "../../core/music-files/files-view.ts";
import type { SyncView } from "../../core/sync/view.ts";
import type { PairingView } from "../../core/pairing/view.ts";
import type { PairingService } from "../pairing/service.ts";
import type { SyncService } from "../sync/service.ts";

export interface ListDeps {
  readonly sync: Pick<SyncService, "view" | "list" | "pin" | "unpin" | "watch" | "oneLook">;
  readonly pairing: Pick<PairingService, "view">;
  /** The key of the account the pairing's token reads (not the email), or null when not paired or not known. */
  readonly account: () => string | null;
  /** Opens a class's document for play, as this account's (the clock's own open); the snapshot carries the error, if any. */
  readonly open: (name: string, text: string, owner: string) => Snapshot;
  /** The Swedebeat sign-in state (main/mix/service.ts); never a token. */
  readonly mix: () => MixView;
  /** The music files state of the local classes (main/music-files/files-state.ts); absent: no local class is shown. */
  readonly files?: FilesPort;
}

export interface ListController {
  view(): ListView;
  /** Pins the class as the instructor saw it and opens it; false (nothing started, list refreshed) when refused. */
  start(id: string, hash: string): boolean;
  /** A class file did not open: the list shows it, and stays as it was. */
  fileFailed(error: FileErrorView): void;
  dismissFileError(): void;
  /** The class being played has ended, or a class file replaced it: unpins it and drops its snapshot. */
  release(): void;
}

export function createListController(d: ListDeps): ListController {
  let fresh = false;
  let cached: readonly ClassRow[] = [];
  let snapshot: RowSnapshot | null = null;
  let fileError: FileErrorView | null = null;
  let fileErrorNo = 0;
  let who = "";
  let lastKey: string | null = null;
  let listNo = 0;
  let last: LastSync | null = null;
  const stale = (): void => {
    fresh = false;
  };
  /** The list's account and the last result under it. */
  const remember = (sync: SyncView, pairing: PairingView): void => {
    const key = d.account();
    if (key !== null && key !== lastKey) {
      lastKey = key;
      listNo += 1;
      last = null;
    }
    last = lastSync(last, { sync, pairing });
  };
  // Also at each change sync tells of: a result can come while the window shows a class and asks nothing.
  d.sync.watch(() => {
    stale();
    remember(d.sync.view(), d.pairing.view());
  });

  const look = (): ListView => {
    const pairing = d.pairing.view();
    // Another pairing or account, another list: read it again. The key is the account's
    // stable id's, never the email's: an account with the same email is another account.
    const key = d.account();
    const account = pairing.state === "paired" ? `paired:${key ?? ""}` : pairing.state;
    if (account !== who) {
      who = account;
      stale();
      d.files?.reset();
      // The snapshot is the account's it was taken under: never shown under another pairing.
      snapshot = null;
    }
    // The rows before the view: reading them is what finds a class that cannot be listed.
    if (!fresh) {
      cached = d.sync.list();
      fresh = true;
    }
    const sync = d.sync.view();
    // It lives only while the class is being played, and not while the cache is being wiped.
    if (sync.pinned === null || sync.wiping) snapshot = null;
    remember(sync, pairing);
    return { sync, pairing, listNo, lastSync: last, rows: listRows(cached, sync.pinned, snapshot), fileError, fileErrorNo, mix: d.mix(), files: sync.pinned === null ? (d.files?.view(cached) ?? []) : [] };
  };

  return {
    // The rows and the music files of its local classes come from the same documents.
    view: () => d.sync.oneLook(look),
    start(id, hash) {
      // One class at a time: the shell refuses, whatever the page shows.
      if (d.sync.view().pinned !== null) return false;
      // Not while a sign-out is deleting the account's mixes.
      if (d.mix().signingOut) return false;
      // Only a row the instructor was shown; the pin then checks that it is still that version.
      const row = cached.find((r) => r.id === id && r.hash === hash);
      // A class whose music is of a kind this player does not know is listed but never started.
      if (row !== undefined && row.source === "unknown") return false;
      // A local class waits for its music files check or search: the answer decides local playback or the manual clock.
      if (row !== undefined && row.source === "local" && d.files?.held(id, hash) === true) return false;
      const owner = d.account();
      const document = row === undefined || owner === null ? null : d.sync.pin(id, hash);
      if (row === undefined || owner === null || document === null) {
        stale();
        return false;
      }
      const opened = d.open(row.title, JSON.stringify(document), owner);
      if (opened.error !== null || opened.doc === null) {
        d.sync.unpin();
        stale();
        return false;
      }
      snapshot = snapshotOf(row);
      fileError = null;
      return true;
    },
    fileFailed(error) {
      fileError = error;
      fileErrorNo += 1;
    },
    dismissFileError() {
      fileError = null;
    },
    release() {
      snapshot = null;
      // The class ended: its files are checked again when the list shows it.
      d.files?.reset();
      d.sync.unpin();
      stale();
    },
  };
}
