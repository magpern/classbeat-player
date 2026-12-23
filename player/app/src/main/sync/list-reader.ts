// Reads the class list's documents from the cache, and says what it found: the classes whose file is
// damaged, and what a disk fault kept it from reading (docs/design/class-list.md, "A class file that
// cannot be read on the desktop"). While something could not be read it reads again by itself, after
// the fault backoff, whatever the pairing or the sync says. It deletes nothing and logs nothing.
import { backoffMs } from "../../core/sync/backoff-policy.ts";
import { lastingFault } from "../../core/sync/fault-policy.ts";
import type { Faults, SyncState } from "../../core/sync/sync-model.ts";
import type { ClassCache } from "./cache.ts";

type Documents = ReadonlyMap<string, Readonly<Record<string, unknown>>>;

export interface ListReaderDeps {
  readonly cache: Pick<ClassCache, "look" | "probe">;
  readonly state: () => SyncState;
  /** Whether anything cached may be shown for the pairing now. */
  readonly serves: () => boolean;
  /** Takes what a read found; the watchers are told when it changed. */
  readonly found: (damaged: readonly string[], faults: Faults | null) => void;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface ListReader {
  /** The documents the class list shows, by class id: none while nothing may be shown, or the folder cannot be read. */
  read(): Documents;
  stop(): void;
}

export function createListReader(d: ListReaderDeps): ListReader {
  let timer: unknown = null;
  /** The reads the timer has made since the last one without a fault. */
  let tries = 0;
  let stopped = false;

  const disarm = (): void => {
    if (timer !== null) d.clearTimer(timer);
    timer = null;
    tries = 0;
  };
  /** One wait at a time: a read in between, for another reason, neither shortens nor restarts it. */
  const arm = (): void => {
    if (timer !== null || stopped) return;
    timer = d.setTimer(() => {
      timer = null;
      tries += 1;
      read();
    }, backoffMs(tries + 1));
  };

  function read(): Documents {
    const documents = new Map<string, Readonly<Record<string, unknown>>>();
    const damaged: string[] = [];
    const ids = new Set<string>();
    const lasting: boolean[] = [];
    let folder = false;
    if (d.serves()) {
      const { held, account } = d.state();
      try {
        d.cache.probe();
      } catch (e) {
        folder = true;
        lasting.push(lastingFault(e));
        for (const id of held.keys()) ids.add(id);
      }
      for (const [id, hash] of folder ? [] : held) {
        try {
          const file = d.cache.look(id);
          // Only the paired account's document, in the version held, is listed.
          if (file.is === "class" && file.found.hash === hash && file.found.account === account) documents.set(id, file.found.document);
          else if (file.is === "damaged") damaged.push(id);
        } catch (e) {
          ids.add(id);
          lasting.push(lastingFault(e));
        }
      }
    }
    const faults: Faults | null = lasting.length === 0 ? null : { ids, folder, none: documents.size === 0, lasting: lasting.every((x) => x) };
    if (faults === null) disarm();
    else arm();
    d.found(damaged, faults);
    return documents;
  }

  return {
    read,
    stop() {
      stopped = true;
      disarm();
    },
  };
}
