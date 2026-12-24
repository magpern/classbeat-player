// A sync moves nothing (docs/design/class-list.md), on the real class list page: the places of every
// key, the filter and every row are measured before, during and after a sync, with what has the
// focus and what the live region says. Screenshots of the three go to screenshots/ (CI keeps them for
// the Designer). Headless Chrome over fixture views, the page's timers on a fake clock; no network.
// Needs `npm run build`.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { lastSync } from "../../src/core/list/last-result.ts";
import type { ListRow } from "../../src/core/list/rows.ts";
import type { ListView } from "../../src/core/list/view.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { PAIRED, row, rows, SYNCED, view } from "../unit/list-fixtures.ts";
import { check } from "./checks.ts";
import { launchChrome, openList, SHOT_DIR } from "./page.ts";
import type { Opened } from "./page.ts";
import { SIZES } from "./states.ts";

let browser: Browser;
before(async () => {
  mkdirSync(SHOT_DIR, { recursive: true });
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

const TWELVE = rows(["Beginners: find your legs", "Friday party ride", "FTP test", "Hill repeats", "Late summer long ride", "Monday morning endurance", "Pyramid intervals", "Recovery spin", "Short and sharp", "Sweet spot builder", "Tempo and tension", "Thursday threshold"]);
/** 'Paired as' long enough to take two lines at 1000 px. */
const LONG: ListView["pairing"] = { ...PAIRED, email: "ana.margareta.lindqvist-bergstrom@spinning.studios.example.com", deviceName: "The studio computer by the window in the upper room of the Kungsholmen club" };

type Result = "synced" | "offline" | "waiting";
interface Case {
  readonly rows: readonly ListRow[];
  readonly incomplete: boolean;
  readonly pairing?: ListView["pairing"];
  readonly unsaved?: boolean;
  readonly fileError?: ListView["fileError"];
}

function steps(c: Case, status: Result): { before: ListView; during: ListView } {
  const sync: SyncView = { ...SYNCED, status, classes: c.rows.length, incomplete: c.incomplete, unsaved: c.unsaved === true };
  const base = { rows: [...c.rows], fileError: c.fileError ?? null, ...(c.pairing === undefined ? {} : { pairing: c.pairing }) };
  const first = view({ ...base, sync });
  const last = lastSync(null, first);
  return { before: { ...first, lastSync: last }, during: { ...first, lastSync: last, sync: { ...sync, status: "syncing", unsaved: false } } };
}

/** The place and size of every key, the filter, every row and what holds them. */
const places = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll("button, input, #filter, #count, .cols, .list, .row, .panel, .foot")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.tagName}#${el.id}.${el.className} "${(el.textContent ?? "").slice(0, 40)}" ${r.x},${r.y} ${r.width}x${r.height}`;
      }),
  );

/** Remembers what has the focus and every word the live region is given from now on. */
const watch = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const w = window as unknown as { __focus: Element | null; __said: string[] };
    const live = document.getElementById("spoken")!;
    w.__focus = document.activeElement;
    w.__said = [live.textContent ?? ""];
    new MutationObserver(() => void w.__said.push((live.textContent ?? "").replace(/\u00a0$/, ""))).observe(live, { childList: true, characterData: true, subtree: true });
  });
const focusStayed = (page: Page): Promise<boolean> => page.evaluate(() => document.activeElement === (window as unknown as { __focus: Element }).__focus && document.activeElement !== document.body);
/** What was said, once every word waiting for the region has had its turn. */
async function said(page: Page): Promise<string[]> {
  await page.clock.runFor(6000);
  return page.evaluate(() => (window as unknown as { __said: string[] }).__said.filter((t) => t !== ""));
}

/** The next view reaches the page at its next poll, which the fake clock brings. */
async function show(o: Opened, v: ListView): Promise<void> {
  await o.setView(v);
  await o.page.clock.runFor(1100);
}

interface Run {
  readonly size: readonly [number, number];
  readonly c: Case;
  readonly status: Result;
  /** The name of the screenshots; absent: none. */
  readonly shot?: string;
}

async function sync({ size, c, status, shot }: Run): Promise<{ said: string[]; rows: number; dt: number }> {
  const v = steps(c, status);
  const o = await openList(browser, size, v.before, "no-preference", null, (page) => page.clock.install());
  const what = `${shot ?? status} ${size[0]}x${size[1]} from ${status}`;
  const keep = async (phase: string): Promise<void> => {
    if (shot !== undefined) await o.page.screenshot({ path: join(SHOT_DIR, `class-list-sync-${shot}-${phase}-${size[0]}x${size[1]}.png`), animations: "disabled" });
  };
  try {
    await watch(o.page);
    const at = await places(o.page);
    assert.ok(at.length > 2, what);
    await keep("before");
    await show(o, v.during);
    assert.equal(await o.page.locator("#status-slot .st").first().innerText(), "Syncing", what);
    assert.deepEqual(await places(o.page), at, `${what}: the sync's start moved something`);
    assert.ok(await focusStayed(o.page), `${what}: the focus, at the start`);
    await keep("during");
    const report = await check(o.page);
    assert.deepEqual(report.problems, [], what);
    const dt = await o.page.evaluate(() => document.querySelector("#status-slot .dt")!.getBoundingClientRect().height);
    await show(o, v.before);
    assert.deepEqual(await places(o.page), at, `${what}: the sync's end moved something`);
    assert.ok(await focusStayed(o.page), `${what}: the focus, at the end`);
    await keep("after");
    assert.deepEqual(o.errors, [], what);
    assert.deepEqual(o.external, [], what);
    return { said: await said(o.page), rows: report.rows, dt };
  } finally {
    await o.close();
  }
}

// What the page opens on is not said ("Nothing is said for the state a page opens on"): the region is
// empty as the watch starts, and holds only what comes after.
const CASES: readonly (readonly [name: string, c: Case, synced: readonly string[], offline: readonly string[]])[] = [
  ["rows-incomplete", { rows: TWELVE, incomplete: true }, ["Syncing"], ["Syncing", "Offline"]],
  ["rows-complete", { rows: TWELVE, incomplete: false }, ["Syncing", "Up to date"], ["Syncing", "Offline"]],
  ["empty-incomplete", { rows: [], incomplete: true }, ["Syncing"], ["Syncing", "Offline"]],
  ["empty-complete", { rows: [], incomplete: false }, ["Syncing", "Up to date"], ["Syncing", "Offline"]],
];

for (const [name, c, synced, offline] of CASES) {
  test(`${name}: a sync moves no key, filter or row, keeps the focus and says each state once`, { timeout: 120_000 }, async () => {
    for (const size of SIZES) {
      assert.deepEqual((await sync({ size, c, status: "synced", shot: name })).said, synced, `${name} synced`);
      assert.deepEqual((await sync({ size, c, status: "offline" })).said, offline, `${name} offline`);
      await sync({ size, c, status: "waiting" });
      await sync({ size, c: { ...c, unsaved: true }, status: "waiting" });
    }
  });
}

test("a long Paired as line: the status line keeps its height while the sync runs", { timeout: 120_000 }, async () => {
  for (const size of SIZES) {
    for (const c of [{ rows: TWELVE, incomplete: false }, { rows: [], incomplete: false }, { rows: [], incomplete: true }]) {
      for (const status of ["synced", "offline", "waiting"] as const) {
        const { dt } = await sync({ size, c: { ...c, pairing: LONG }, status });
        // At the smallest window the line does wrap, so the case is a real one.
        if (size[0] === 1000 && status === "synced" && !c.incomplete) assert.ok(dt > 30, `two lines: ${dt}`);
      }
    }
  }
});

test("a first sync with rows and a long Paired as: its end moves nothing", async () => {
  for (const size of SIZES) {
    for (const incomplete of [false, true]) {
      const done = view({ rows: TWELVE, pairing: LONG, sync: { status: "synced", classes: TWELVE.length, incomplete } });
      const o = await openList(browser, size, { ...done, sync: { ...done.sync, status: "syncing" } }, "no-preference", null, (page) => page.clock.install());
      try {
        const at = await places(o.page);
        await show(o, { ...done, lastSync: lastSync(null, done) });
        assert.equal(await o.page.locator("#status-slot .st").first().innerText(), incomplete ? "List incomplete" : "Up to date");
        assert.deepEqual(await places(o.page), at, `${size[0]}x${size[1]}, incomplete ${incomplete}`);
      } finally {
        await o.close();
      }
    }
  }
});

test("with a row that cannot be started and with the file-error plate nothing moves either", { timeout: 120_000 }, async () => {
  const newer = [...TWELVE.slice(0, 11), row("Untitled class", 12, { source: "unknown", songs: 0 })];
  const fileError = { message: "This class file is not valid.", fileName: "broken.class.json", details: ["One thing is wrong"] };
  for (const size of SIZES) {
    await sync({ size, c: { rows: newer, incomplete: true }, status: "waiting" });
    // L3: at least four whole rows where the file-error plate and the incomplete line are both shown.
    const { rows: whole } = await sync({ size, c: { rows: TWELVE, incomplete: true, fileError }, status: "synced" });
    assert.ok(whole >= 4, `${size[0]}x${size[1]}: ${whole} whole rows`);
  }
});

test("a sync at the app's start over an incomplete list with no rows: the panel stays, and what it opened on is not said", async () => {
  for (const size of SIZES) {
    const during = view({ sync: { status: "syncing", incomplete: true } });
    const o = await openList(browser, size, during, "no-preference", null, (page) => page.clock.install());
    try {
      await watch(o.page);
      const at = await places(o.page);
      const done = view({ sync: { status: "synced", incomplete: true } });
      await show(o, { ...done, lastSync: lastSync(null, done) });
      assert.deepEqual(await places(o.page), at);
      assert.ok(await focusStayed(o.page));
      assert.equal(await o.page.locator("#status-slot .st").first().innerText(), "List incomplete");
      assert.deepEqual(await said(o.page), []);
    } finally {
      await o.close();
    }
  }
});
