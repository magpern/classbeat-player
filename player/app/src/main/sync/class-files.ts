// The files of the offline class cache (main/sync/cache.ts), read and written one at a time. A class
// file is one of four things: the class that was kept, damaged (it was read and is not), not there,
// or not known (a disk fault). Only a fault throws: nothing is decided about a file that could not
// be read. Nothing here logs.
import { closeSync, fsyncSync, lstatSync, openSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { contentHash } from "classformat/src/index.ts";
import { isStamp } from "../../core/sync/answers.ts";
import type { DeleteInside } from "../safe-delete.ts";

export interface CachedClass {
  readonly account: string;
  readonly hash: string;
  /** Null when the file has no publication time (kept by an older version, or fetched again after damage). */
  readonly publishedAt: string | null;
  readonly document: Readonly<Record<string, unknown>>;
}

/** Reads a file of the cache: its bytes, or null when it is not a plain file within the cap. */
export type CacheReader = (file: string, max: number) => Buffer | null;

/** No such file. */
export const MISSING = Symbol("missing");
/** A link where a file should be: shown not to be the cache's own file, like one that is not JSON. */
const LINK_CODES = new Set(["ELOOP", "EMLINK"]);
export const codeOf = (e: unknown): unknown => (e !== null && typeof e === "object" ? (e as { code?: unknown }).code : undefined);

export const HASH = /^sha256:[0-9a-f]{64}$/;
export const KEY = /^[0-9a-f]{64}$/;
/** A class document is at most 1 MiB (ADR 0002, section 7); a bigger file is refused unread. */
export const MAX_CACHED_FILE_BYTES = 4 * 1024 * 1024;

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The file's JSON; `undefined` when it is shown not to be such a file (not JSON, not a plain file,
 * over the cap); MISSING when there is none. Any other fault (a disk error, no permission) throws.
 */
export function readJson(read: CacheReader, file: string, max: number): unknown {
  let data: Buffer | null;
  try {
    data = read(file, max);
  } catch (e) {
    const code = codeOf(e);
    if (code === "ENOENT") return MISSING;
    if (typeof code === "string" && LINK_CODES.has(code)) return undefined;
    throw e;
  }
  if (data === null) return undefined;
  try {
    return JSON.parse(data.toString("utf8"));
  } catch {
    return undefined;
  }
}

/** `account`: the one a damaged file still names, or null. It says whose the file is not, never whose it is. */
export type ClassFile = { readonly is: "class"; readonly found: CachedClass } | { readonly is: "damaged"; readonly account: string | null } | { readonly is: "missing" };

/** What the class file is; the document must still have the hash it was kept with. Throws on a fault. */
export function readClassFile(read: CacheReader, file: string): ClassFile {
  const raw = readJson(read, file, MAX_CACHED_FILE_BYTES);
  if (raw === MISSING) return { is: "missing" };
  const account = isObject(raw) && typeof raw.account === "string" && KEY.test(raw.account) ? raw.account : null;
  if (!isObject(raw) || raw.v !== 1 || account === null || typeof raw.hash !== "string" || !HASH.test(raw.hash) || !isObject(raw.document) || !hasHash(raw.document, raw.hash)) return { is: "damaged", account };
  // A missing or malformed time only leaves the time unknown; the class itself is good.
  return { is: "class", found: { account, hash: raw.hash, publishedAt: isStamp(raw.published_at) ? raw.published_at : null, document: raw.document } };
}

function hasHash(document: Record<string, unknown>, hash: string): boolean {
  try {
    return contentHash(document) === hash;
  } catch {
    // A value no hash can be made of (a lone surrogate, say) is not the document that was kept.
    return false;
  }
}

/** Writes `text` to `file` so that a reader sees the old file or the new one, never a part. */
export function writeAtomic(remove: DeleteInside, file: string, text: string): void {
  const tmp = `${file}.tmp`;
  const clear = (path: string): void => {
    if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) remove(dirname(path), path);
  };
  // A stale temporary file, or a link planted there, is removed (the link, never its target); the
  // new one is then created exclusively, so nothing that appears meanwhile is followed.
  clear(tmp);
  try {
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // A folder in the file's place cannot be renamed over: it goes once the new file is whole.
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile() === false) clear(file);
    renameSync(tmp, file);
  } catch (e) {
    try {
      clear(tmp);
    } catch {
      // Dropped at the next load or write; the fault that counts is the write's.
    }
    throw e;
  }
}
