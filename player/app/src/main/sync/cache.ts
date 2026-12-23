// The offline class cache, in the app's own folder (plan, section 5, "Offline"): one file per
// class, each written atomically (a new file, flushed, then renamed over the old), and the sync
// cursor with the key of the account it belongs to. Readable by this user only. Nothing here logs.
//
//   <dir>/sync.json          the account, the cursor, the skip markers and the classes held, always one
//                            write (main/sync/sync-file.ts)
//   <dir>/classes/<id>.json  {"v":1,"account":"<key>","hash":"sha256:…","document":{…},"published_at":"<stamp>"}
//                            (published_at is optional: a file kept before it existed still loads, its time unknown)
//   <dir>/wipe.pending       written before a wipe deletes anything, deleted only once all else is
//
// Every class file names its account. A class file that does not read back as exactly this, with the
// hash it was kept with, is damaged: never guessed at, listed or played, and kept, as the mark that
// the class is to be fetched again. It cannot say whose it is, so it is the account's in sync.json.
// A class held whose file is gone, or is another version, gets such a file in its place (`stand`):
//   {"v":1,"account":"<key>"}
// sync.json lists the classes held, with their hashes, so that one deleted or swapped while the app was
// closed is noticed: at the load a listed class whose file is gone or has another hash is damaged too.
// Nothing is written for it then: the list is its mark, and names it as damaged from the next cursor on.
// The list may lack a class but never names one wrongly, also when the app stops between two writes:
// before a class file changes, the list lets go of it, or names what is about to be written.
// A class file that is not in the list is held, as in a cache from before the list.
// The cache is loaded only as one account's: a class file of another account, or class files, damaged
// ones too, with no cursor of their account, mean the cache is wiped before anything syncs.
// A file or folder that cannot be read at all (a disk fault) decides nothing: the load throws and
// every file stays, to be read again later.
// While the wipe marker is there nothing is loaded, kept, committed or read for play. A class is
// read for play only when its document still has the hash it was kept with.
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isClassId, isStamp } from "../../core/sync/answers.ts";
import { readCapped } from "../capped-read.ts";
import { deleteInside, linkAt } from "../safe-delete.ts";
import type { DeleteInside } from "../safe-delete.ts";
import { codeOf, HASH, KEY, readClassFile, readJson, writeAtomic } from "./class-files.ts";
import type { CachedClass, CacheReader, ClassFile } from "./class-files.ts";
import { MAX_SYNC_FILE_BYTES, parseSyncFile, syncFileText } from "./sync-file.ts";
import type { SyncFile } from "./sync-file.ts";

export { MAX_CACHED_FILE_BYTES } from "./class-files.ts";
export type { CachedClass, CacheReader, ClassFile } from "./class-files.ts";
export { MAX_SKIPPED } from "./sync-file.ts";

export interface StoredSync {
  readonly account: string | null;
  readonly cursor: number;
  /** Class id to content hash. */
  readonly held: ReadonlyMap<string, string>;
  /** When each class was published, for the classes whose file says so. */
  readonly published: ReadonlyMap<string, string>;
  /** The skip markers: class ids whose newer version was rejected as unusable (empty when none or unreadable). */
  readonly skipped: ReadonlySet<string>;
  /** Those of `skipped` to ask for again, with the time each was published; absent when none. */
  readonly again?: ReadonlyMap<string, string | null>;
  /** The damaged classes: their file is not the class that was kept, or a listed one's is gone. Not in `held`. */
  readonly damaged: ReadonlySet<string>;
  /** A wipe is unfinished, or the cache is not one account's: it must be wiped before use. */
  readonly wipePending: boolean;
}

export interface ClassCache {
  /** Throws on a fault reading the folder or a file other than its absence; nothing is deleted then. */
  load(): StoredSync;
  /** Throws when the class could not be kept, or while a wipe is unfinished. `publishedAt`: null when not known. */
  keep(account: string, id: string, hash: string, document: Readonly<Record<string, unknown>>, publishedAt: string | null): void;
  /** Puts a mark in the place of a class file that is gone or not the one held: it reads as damaged, of this account. Throws when it could not. */
  stand(account: string, id: string): void;
  /** Gives the class this publication time, when its file is still the version with this hash. Throws when it could not be written. */
  date(account: string, id: string, hash: string, publishedAt: string): void;
  /** Throws when one of them could not be deleted. */
  remove(ids: readonly string[]): void;
  /** Throws when the cursor could not be kept, or while a wipe is unfinished. `skipped`, `again` and `held` (main/sync/sync-file.ts) are kept in the same write. */
  commit(account: string, cursor: number, skipped?: readonly string[], again?: ReadonlyMap<string, string | null>, held?: ReadonlyMap<string, string | null>): void;
  /** What the class's file is now. Throws on a fault reading it; nothing is known about it then. */
  look(id: string): ClassFile;
  /** The document, only when it still has the hash it was kept with; null otherwise. */
  read(id: string): CachedClass | null;
  /** Throws when the class folder is there and cannot be read. */
  probe(): void;
  /** Records on disk that the cache must be wiped before it is used again, and deletes no class. Throws when it could not. */
  mark(): void;
  /**
   * Deletes every class and the cursor. Throws when anything is left; the marker then stays. `last`
   * false: something that is wiped with the cache is left, which counts as left here.
   */
  wipe(last?: boolean): void;
}

export const SYNC_FILE = "sync.json";
export const CLASSES_DIR = "classes";
export const WIPE_FILE = "wipe.pending";
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;

/**
 * `account` is an opaque key (64 hex characters), never an address or a token. `remove` deletes a
 * path inside a folder (`deleteInside`; a test stands in a delete that fails, as a locked file does
 * on Windows), and `read` reads a file (`readCapped`; a test stands in a disk fault).
 */
export function classCache(dir: string, remove: DeleteInside = deleteInside, read: CacheReader = readCapped): ClassCache {
  const classes = join(dir, CLASSES_DIR);
  const marker = join(dir, WIPE_FILE);
  const unfinished = (): boolean => existsSync(marker);
  const classFile = (id: string): string => {
    // The id names a file, so only the contract's own form is ever used in a path.
    if (!isClassId(id)) throw new Error("not a class id");
    return join(classes, `${id}.json`);
  };
  /** Both folders exist and are this user's only, also when an older run made them wider. */
  const tighten = (): void => {
    for (const d of [dir, classes]) if (existsSync(d)) chmodSync(d, 0o700);
  };
  const ensure = (): void => {
    if (unfinished()) throw new Error("a wipe is unfinished");
    mkdirSync(classes, { recursive: true, mode: 0o700 });
    tighten();
  };
  /** The names in the class folder; none when there is no folder yet. Any other fault throws. */
  const classNames = (): string[] => {
    try {
      return readdirSync(classes);
    } catch (e) {
      if (codeOf(e) === "ENOENT") return [];
      throw e;
    }
  };
  const dropped = (path: string): void => {
    try {
      remove(classes, path);
    } catch {
      // Not held, so nothing reads it.
    }
  };
  const look = (id: string): ClassFile => (unfinished() ? { is: "missing" } : readClassFile(read, classFile(id)));
  /** sync.json as this cache last read or wrote it; null before that, and once a wipe is asked. */
  let file: SyncFile | null = null;
  const save = (next: Parameters<typeof syncFileText>[0]): void => {
    ensure();
    const { text, file: written } = syncFileText(next);
    writeAtomic(remove, join(dir, SYNC_FILE), text);
    file = written;
  };
  /** The class file is about to become this version, or (null) to go: the list is right before and after. */
  const relist = (ids: readonly string[], hash: string | null): void => {
    const f = file;
    const stale = f === null ? [] : ids.filter((id) => f.held.has(id) && (hash === null || f.held.get(id) !== hash));
    if (f === null || stale.length === 0) return;
    const held = new Map(f.held);
    for (const id of stale) {
      // The listed version is there: either one is good, so the list says nothing of the class meanwhile.
      // It is not: only the new version will be, and until then the class is damaged.
      if (hash === null || isListed(id, f.held.get(id))) held.delete(id);
      else held.set(id, hash);
    }
    save({ ...f, held });
  };
  const isListed = (id: string, hash: string | null | undefined): boolean => {
    try {
      const now = look(id);
      return now.is === "class" && now.found.hash === hash;
    } catch {
      return false;
    }
  };
  const writeClass = (account: string, id: string, hash: string, document: Readonly<Record<string, unknown>>, publishedAt: string | null): void =>
    writeAtomic(remove, classFile(id), JSON.stringify({ v: 1, account, hash, document, ...(publishedAt === null ? {} : { published_at: publishedAt }) }));
  const mark = (): void => {
    file = null;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeAtomic(remove, marker, JSON.stringify({ v: 1 }));
    } catch {
      // No room for it, say. Without the cursor the classes are no account's: `load` has them wiped too.
      remove(dirname(dir), join(dir, SYNC_FILE));
    }
  };

  return {
    load() {
      const none = { account: null, cursor: 0, held: new Map<string, string>(), published: new Map<string, string>(), skipped: new Set<string>(), damaged: new Set<string>() };
      file = null;
      if (unfinished()) return { ...none, wipePending: true };
      try {
        tighten();
      } catch {
        // Tried again before the next write, which then fails instead.
      }
      // The markers and the list belong to the account the file names.
      const meta = parseSyncFile(readJson(read, join(dir, SYNC_FILE), MAX_SYNC_FILE_BYTES));
      const account = meta?.account ?? null;
      const held = new Map<string, string>();
      const published = new Map<string, string>();
      const damaged = new Set<string>();
      let foreign = false;
      for (const name of classNames()) {
        const id = name.match(FILE)?.[1];
        if (id === undefined) {
          // A leftover temporary file is dropped (if it cannot be, it is tried again at the next load).
          if (name.endsWith(".json.tmp")) dropped(join(classes, name));
          continue;
        }
        const one = readClassFile(read, classFile(id));
        // Gone since the folder was listed: nothing to hold.
        if (one.is === "missing") continue;
        const named = one.is === "class" ? one.found.account : one.account;
        // A damaged file that names no account is the one's in sync.json; with none there, nobody's.
        if (account === null || (named !== null && named !== account)) foreign = true;
        else if (one.is === "damaged") damaged.add(id);
        else {
          held.set(id, one.found.hash);
          if (one.found.publishedAt !== null) published.set(id, one.found.publishedAt);
        }
      }
      // Nothing of another account, or of no account on record, is ever loaded as this one's.
      if (foreign) return { ...none, wipePending: true };
      if (meta === null) return { ...none, wipePending: false };
      // Deleted or swapped while the app was closed, or listed as damaged: not the class that was kept.
      for (const [id, hash] of meta.held) {
        if (hash !== null && held.get(id) === hash) continue;
        held.delete(id);
        published.delete(id);
        damaged.add(id);
      }
      file = meta;
      const { cursor, skipped, again } = meta;
      return { account, cursor, held, published, skipped, ...(again.size > 0 ? { again } : {}), damaged, wipePending: false };
    },
    keep(account, id, hash, document, publishedAt) {
      if (!KEY.test(account) || !HASH.test(hash) || (publishedAt !== null && !isStamp(publishedAt))) throw new Error("not a class to keep");
      classFile(id);
      ensure();
      relist([id], hash);
      writeClass(account, id, hash, document, publishedAt);
    },
    date(account, id, hash, publishedAt) {
      if (!isStamp(publishedAt)) throw new Error("not a time");
      let now: ClassFile;
      try {
        now = look(id);
      } catch {
        // It cannot be read now: only its date stays the earlier one.
        return;
      }
      if (now.is !== "class" || now.found.account !== account || now.found.hash !== hash) return;
      ensure();
      writeClass(account, id, hash, now.found.document, publishedAt);
    },
    stand(account, id) {
      if (!KEY.test(account)) throw new Error("not a mark");
      const path = classFile(id);
      ensure();
      writeAtomic(remove, path, JSON.stringify({ v: 1, account }));
    },
    remove(ids) {
      const paths = ids.map(classFile);
      try {
        relist(ids, null);
      } catch {
        // No room to write, say: the classes go all the same. If the app stops now, each is asked for once more.
      }
      for (const path of paths) remove(classes, path);
    },
    commit(account, cursor, skipped = [], again = new Map(), held = new Map()) {
      save({ account, cursor, skipped, again, held });
    },
    look,
    read(id) {
      try {
        const now = look(id);
        return now.is === "class" ? now.found : null;
      } catch {
        return null;
      }
    },
    probe() {
      classNames();
    },
    mark,
    wipe(last = true) {
      const parent = dirname(dir);
      // A link in the folder's place goes itself: what it names is not the cache's to empty.
      if (linkAt(parent, dir)) remove(parent, dir);
      // The mark is on disk before anything is deleted, so a wipe cut short is finished later.
      mark();
      for (const name of readdirSync(dir)) if (name !== WIPE_FILE) remove(parent, join(dir, name));
      if (readdirSync(dir).some((name) => name !== WIPE_FILE)) throw new Error("the cache is not wiped");
      if (!last) throw new Error("what goes with the cache is not wiped");
      remove(parent, marker);
      remove(parent, dir);
    },
  };
}
