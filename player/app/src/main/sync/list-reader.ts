// Reads the class list's documents from the cache, and says what it found: the classes whose file is
// damaged, gone or not the class that is held (docs/design/class-list.md, "A damaged saved class"), and
// what a disk fault kept it from reading ("A class file that cannot be read on the desktop"). In one
// look, however many ask, each class file is read and hashed at most once. While something could not be read it reads again by itself, after
// the fault backoff, whatever the pairing or the sync says. It deletes nothing and logs nothing.
import { hasRow } from "../../core/sync/class-list.ts";
import { backoffMs } from "../../core/sync/backoff-policy.ts";
import { lastingFault } from "../../core/sync/fault-policy.ts";
import type { Faults, SyncState } from "../../core/sync/sync-model.ts";
import type { CachedClass, ClassCache, ClassFile } from "./cache.ts";

type Documents = ReadonlyMap<string, Readonly<Record<string, unknown>>>;

export interface ListReaderDeps {
  readonly cache: Pick<ClassCache, "look" | "probe">;
  readonly state: () => SyncState;
  /** Whether anything cached may be shown for the pairing now. */
  readonly serves: () => boolean;
  /**
   * Takes what a read found; the watchers are told when it changed. `bare`: the damaged ones with no
   * damaged file to be known by at the next start: it is gone, or it is another version of the class.
   * `hidden`: read back as held, and the list has no row for it.
   */
  readonly found: (damaged: readonly string[], faults: Faults | null, bare: readonly string[], hidden: readonly string[]) => void;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface ListReader {
  /** The documents the class list shows, by class id: none while nothing may be shown, or the folder cannot be read. */
  read(): Documents;
  /** One class as `read` would list it, with only its own file read; null when it would not be listed. */
  one(id: string): CachedClass | null;
  /** Runs `fn` as one look at the list: what it, and what it sets off, reads of a class file is read once. */
  look<T>(fn: () => T): T;
  /** The files are about to change: what this look has read is read again. */
  changing(): void;
  stop(): void;
}

export function createListReader(d: ListReaderDeps): ListReader {
  let timer: unknown = null;
  /** The reads the timer has made since the last one without a fault. */
  let tries = 0;
  let stopped = false;
  /** How many looks are under way, one inside another; what they read goes with the last. */
  let looks = 0;
  let files = new Map<string, () => ClassFile>();

  function look<T>(fn: () => T): T {
    looks += 1;
    try {
      return fn();
    } finally {
      looks -= 1;
      if (looks === 0) files = new Map();
    }
  }
  /** The class's file, read once in this look; a fault is thrown again. */
  const fileOf = (id: string): ClassFile => {
    let file = files.get(id);
    if (file === undefined) {
      try {
        const is = d.cache.look(id);
        file = () => is;
      } catch (e) {
        file = () => {
          throw e;
        };
      }
      files.set(id, file);
    }
    return file();
  };
  /** Only the paired account's document, in the version held, is listed. */
  const listed = (file: ClassFile, hash: string, account: string | null): CachedClass | null => (file.is === "class" && file.found.hash === hash && file.found.account === account ? file.found : null);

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
      look(read);
    }, backoffMs(tries + 1));
  };

  function read(): Documents {
    const documents = new Map<string, Readonly<Record<string, unknown>>>();
    const damaged: string[] = [];
    const bare: string[] = [];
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
          const file = fileOf(id);
          const good = listed(file, hash, account);
          if (good !== null) documents.set(id, good.document);
          else {
            damaged.push(id);
            // One that names another account stays as it is: the next start wipes for it, as for any.
            if (file.is === "missing" || (file.is === "class" && file.found.account === account)) bare.push(id);
          }
        } catch (e) {
          ids.add(id);
          lasting.push(lastingFault(e));
        }
      }
    }
    const faults: Faults | null = lasting.length === 0 ? null : { ids, folder, none: documents.size === 0, lasting: lasting.every((x) => x) };
    if (faults === null) disarm();
    else arm();
    d.found(damaged, faults, bare, [...documents].filter(([, doc]) => !hasRow(doc)).map(([id]) => id));
    return documents;
  }

  return {
    read: () => look(read),
    one(id) {
      const { held, account } = d.state();
      const hash = held.get(id);
      if (hash === undefined || !d.serves()) return null;
      return look(() => {
        try {
          const good = listed(fileOf(id), hash, account);
          if (good !== null) return good;
        } catch {
          // The read below says so.
        }
        read();
        return null;
      });
    },
    look,
    changing() {
      files = new Map();
    },
    stop() {
      stopped = true;
      disarm();
    },
  };
}
