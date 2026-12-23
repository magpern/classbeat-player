// Class sync's edge for the tests of what a disk does: the real cache in a temporary folder, a fake
// player API, timers fired by hand, and faults a test switches on for a file, the class folder or a
// write. No network, no real account.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentHash } from "classformat/src/index.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import { readCapped } from "../../src/main/capped-read.ts";
import { deleteInside } from "../../src/main/safe-delete.ts";
import { classCache, CLASSES_DIR, MAX_CACHED_FILE_BYTES, SYNC_FILE } from "../../src/main/sync/cache.ts";
import type { ClassCache } from "../../src/main/sync/cache.ts";
import { createSyncService } from "../../src/main/sync/service.ts";
import type { SyncCredential, SyncService } from "../../src/main/sync/service.ts";
import { readJson, SCHEMA_DIR } from "./fixtures.ts";
import { classBody, err, ID_A, ID_B, ID_C, ok, page, STAMP } from "./sync-fixtures.ts";

export const ANN = "a".repeat(64);
export const BOB = "b".repeat(64);
const TOKEN = `cbp_dev_${"t".repeat(43)}`;
export const pairedAs = (account: string, expired = false): SyncCredential => ({ origin: "https://classbeat.example", token: TOKEN, account, expired });
export const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 15));

/** A Swedebeat class the player API's answer may carry, by its title and its mix. */
const mix = (title: string, id: string): Record<string, unknown> => {
  const text = JSON.stringify(readJson(join(SCHEMA_DIR, "class-format", "v1", "examples", "valid", "class-swedebeat-mix.json")));
  const doc = JSON.parse(text.replaceAll("mix_2024-11-01-Ride_45", id)) as { class: Record<string, unknown> };
  doc.class.title = title;
  return { ...doc };
};
export const DOCS: Readonly<Record<string, Record<string, unknown>>> = { [ID_A]: mix("Alpha", "mix_a"), [ID_B]: mix("Bravo", "mix_b"), [ID_C]: mix("Charlie", "mix_c") };

interface Timer {
  readonly fn: () => void;
  readonly ms: number;
}

export function diskRig() {
  const root = mkdtempSync(join(tmpdir(), "cbp-disk-"));
  const dir = join(root, "class-cache");
  const file = (id: string): string => join(dir, CLASSES_DIR, `${id}.json`);
  const timers = new Set<Timer>();
  const services: SyncService[] = [];
  const r = {
    dir,
    file,
    timers,
    credential: pairedAs(ANN) as SyncCredential | null,
    now: 1_000_000,
    /** The class ids asked for by id, in order. */
    fetched: [] as string[],
    /** How often a page of changes was asked for. */
    pages: 0,
    /** What the fake API answers; a class it is not told about is the one in DOCS. */
    changes: ((after) => ok(page([], after))) as (after: number) => HttpAnswer,
    classes: new Map<string, HttpAnswer>(),
    /** A fault's code by class id. */
    unreadable: new Map<string, string>(),
    /** The class folder cannot be listed, with this code. */
    folder: null as string | null,
    /** Which write to the cache fails. */
    failing: new Set<"keep" | "date" | "remove" | "commit" | "stand">(),
    deleted: [] as string[],
    /** The class files read from the disk, in order, by class id. */
    reads: [] as string[],
    told: 0,

    cache(): ClassCache {
      const read = (f: string, max: number): Buffer | null => {
        const id = Object.keys(DOCS).find((x) => f === file(x));
        if (id !== undefined) r.reads.push(id);
        const code = id === undefined ? undefined : r.unreadable.get(id);
        if (code !== undefined) throw Object.assign(new Error(code), { code });
        return readCapped(f, max);
      };
      const remove = (from: string, path: string): void => {
        if (existsSync(path)) r.deleted.push(path);
        deleteInside(from, path);
      };
      const real = classCache(dir, remove, read);
      const guard = <A extends unknown[]>(what: "keep" | "date" | "remove" | "commit" | "stand", fn: (...a: A) => void) => (...a: A): void => {
        if (r.failing.has(what)) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        fn(...a);
      };
      const probe = (): void => {
        if (r.folder !== null) throw Object.assign(new Error(r.folder), { code: r.folder });
        real.probe();
      };
      return { ...real, probe, keep: guard("keep", real.keep), date: guard("date", real.date), remove: guard("remove", real.remove), commit: guard("commit", real.commit), stand: guard("stand", real.stand) };
    },
    /** The cache as a finished earlier run left it: these classes of Ann's, at cursor 5. */
    filled(ids: readonly string[] = [ID_A, ID_B, ID_C], skipped: string[] = []): void {
      const cache = classCache(dir);
      for (const id of ids) cache.keep(ANN, id, contentHash(DOCS[id]), DOCS[id], STAMP);
      cache.commit(ANN, 5, skipped);
    },
    async start(): Promise<SyncService> {
      for (const s of services.splice(0)) s.stop();
      assert.equal(timers.size, 0, "a service that stopped left a timer");
      const s = createSyncService({
        now: () => r.now,
        call: async (req): Promise<HttpAnswer> => {
          const url = new URL(req.path, "http://x");
          if (url.pathname === "/api/player/changes") {
            r.pages++;
            return r.changes(Number(url.searchParams.get("after")));
          }
          const id = /\/classes\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1] ?? "";
          r.fetched.push(id);
          return r.classes.get(id) ?? (DOCS[id] === undefined ? err(404, { error: "not_found" }) : ok(classBody(id, DOCS[id], 1)));
        },
        cache: r.cache(),
        credential: () => r.credential,
        identify: () => undefined,
        report: () => undefined,
        setTimer: (fn, ms) => {
          const t = { fn, ms };
          timers.add(t);
          return t;
        },
        clearTimer: (t) => void timers.delete(t as Timer),
      });
      s.watch(() => void r.told++);
      services.push(s);
      s.start();
      await settle();
      return s;
    },
    /** Fires the timer set for `ms`. */
    async fire(ms: number): Promise<void> {
      const t = [...timers].find((x) => x.ms === ms);
      assert.ok(t !== undefined, `a timer of ${ms} ms is set, not ${[...timers].map((x) => x.ms).join(", ")}`);
      timers.delete(t);
      r.now += ms;
      t.fn();
      await settle();
    },
    /** The cursor file without its list of the held classes, and that list. */
    onDisk(): Record<string, unknown> {
      const rest = JSON.parse(readFileSync(join(dir, SYNC_FILE), "utf8")) as Record<string, unknown>;
      delete rest.held;
      return rest;
    },
    listed: (): unknown => (JSON.parse(readFileSync(join(dir, SYNC_FILE), "utf8")) as { held?: unknown }).held ?? {},
    /** Every file in the class folder. */
    names: (): string[] => (existsSync(join(dir, CLASSES_DIR)) ? readdirSync(join(dir, CLASSES_DIR)).sort() : []),
    end(): void {
      for (const s of services) s.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
  return r;
}

export type DiskRig = ReturnType<typeof diskRig>;

/** The ways a saved class is damaged. */
export const DAMAGE: Readonly<Record<string, (file: string) => void>> = {
  "not JSON": (f) => writeFileSync(f, readFileSync(f, "utf8").slice(0, 200)),
  "a wrong hash": (f) => writeFileSync(f, readFileSync(f, "utf8").replace(/"title":"[A-Za-z]+/, '"title":"Changed')),
  "over the cap": (f) => writeFileSync(f, " ".repeat(MAX_CACHED_FILE_BYTES + 1)),
  "another shape": (f) => writeFileSync(f, "[]"),
  empty: (f) => writeFileSync(f, ""),
};
export const damage = (f: string): void => DAMAGE["not JSON"](f);
