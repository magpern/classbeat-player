// The phone's class list when classes could not be read, stored or shown, and when the app comes back to
// the front (issues #1179 and #1197, docs/design/class-list.md, "Classes that could not be read, on the
// phones"), in headless Chrome, built as shipped, on the bridge stand-in. Pictures at the app's sizes go to
// screenshots/. No device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { INCOMPLETE_NO_CLASSES, INCOMPLETE_WITH_CLASSES, NEEDS_NEWER, NOT_UPDATED } from "../../src/modes/classes.ts";
import { buildSite, launchChrome, openPhonePage, type PhonePage, shoot } from "./phone-page.ts";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const TEMPO = { id: ID(1), title: "Tempo builder", minutes: 45, songs: 11 };
const HILL = { id: ID(2), title: "Hill repeats", minutes: 50, songs: 12 };
const SIZES: readonly (readonly [number, number])[] = [[390, 844], [844, 390], [360, 640], [640, 360]];
const UNREADABLE = { classes: [], status: "unavailable" };
const SYNCED = { classes: [TEMPO, HILL], status: "synced" };

/** What the stand-in's page side holds, beside the page's own globals. */
interface StandIn {
  __answers: Record<string, unknown>;
  __hold?: string[];
  __held?: (() => void)[];
  __said: string[];
}

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

const open = (answer: unknown, size: readonly [number, number] = [390, 844]): Promise<PhonePage> =>
  openPhonePage(browser, site.dir, "instructor.html", size, { listClasses: answer, syncNow: answer });

/** Lets every answer due be shown. */
const settle = (p: PhonePage): Promise<unknown> => p.page.evaluate(() => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(null); c.port2.postMessage(0); }));

const seen = (p: PhonePage) =>
  p.page.evaluate(() => {
    const line = document.querySelector<HTMLElement>(".status [role=status]")!;
    const detail = document.querySelector<HTMLElement>("p.small[role=status]")!;
    return {
      line: line.hidden ? null : line.textContent,
      detail: detail.hidden ? null : detail.textContent,
      plates: [...document.querySelectorAll<HTMLElement>(".plate")].map((x) => [...x.children].map((c) => c.textContent)),
      rows: [...document.querySelectorAll<HTMLElement>(".key.row")].map((r) => r.innerText.replace(/\n/g, " | ")),
      keys: [...document.querySelectorAll<HTMLElement>("button")].map((b) => b.dataset.action),
    };
  });

async function state(answer: unknown, shot: string) {
  const all = [];
  for (const size of SIZES) {
    const p = await open(answer, size);
    try {
      await settle(p);
      all.push(await seen(p));
      assert.ok((await p.page.evaluate(() => document.documentElement.scrollWidth)) <= size[0], `no sideways scroll at ${size}`);
      assert.deepEqual([p.errors, p.external], [[], []]);
      if (size[0] === 390 || size[0] === 844) await shoot(p.page, `${shot}-${size[0]}x${size[1]}`);
    } finally {
      await p.close();
    }
  }
  for (const s of all) assert.deepEqual(s, all[0]);
  return all[0];
}

test("the saved classes could not be read: the plate alone, no key on it, no class and no cue", async () => {
  // A cue sent along would not be shown either.
  for (const answer of [{ ...UNREADABLE, incomplete: true }, UNREADABLE]) {
    assert.deepEqual(await state(answer, "class-list-unreadable"), {
      line: null,
      detail: null,
      plates: [["The saved classes could not be read", "Close the app and open it again."]],
      rows: [],
      keys: ["unpair", "switch_mode"],
    });
  }
});

test("sync is waiting: with classes, with none, and each incomplete; never a plate or a key to try again", async () => {
  const keys = (rows: number) => ["unpair", ...Array<string>(rows).fill("open_class"), "switch_mode"];
  for (const [classes, incomplete, detail, shot] of [
    [[TEMPO, HILL], false, null, "class-list-waiting"],
    [[], false, null, "class-list-waiting-empty"],
    [[TEMPO, HILL], true, INCOMPLETE_WITH_CLASSES, "class-list-waiting-incomplete"],
    [[], true, INCOMPLETE_NO_CLASSES, "class-list-waiting-incomplete-empty"],
  ] as const) {
    const s = await state({ classes, status: "waiting", ...(incomplete ? { incomplete } : {}) }, shot);
    assert.deepEqual({ line: s.line, detail: s.detail, plates: s.plates, keys: s.keys }, { line: "Sync is waiting", detail, plates: [], keys: keys(classes.length) });
  }
});

test("a class of a format this app does not know says that it needs a newer player in place of its length and songs", async () => {
  const s = await state({ classes: [TEMPO, { ...HILL, needsNewer: true }, { id: ID(3), title: "Untitled class", minutes: 0, songs: 0, needsNewer: true, notUpdated: true }], status: "synced" }, "class-list-needs-newer");
  assert.equal(s.line, "Up to date");
  assert.equal(s.detail, null);
  assert.deepEqual(s.rows, ["Tempo builder | 45 min · 11 songs", `Hill repeats | ${NEEDS_NEWER}`, `Untitled class | ${NEEDS_NEWER} | ${NOT_UPDATED}`]);
});

/** The page after its load, synced, with what it says from then on kept in `__said`. */
async function loaded(answer: unknown = SYNCED): Promise<PhonePage> {
  const p = await open(answer);
  await settle(p);
  assert.deepEqual((await p.native()).map((c) => c[1]), ["syncNow", "listClasses"], "the sync is asked for before the list is read");
  await p.page.evaluate(() => {
    const w = window as unknown as StandIn;
    w.__said = [];
    const words = (n: Node): string => n.textContent ?? "";
    new MutationObserver((changes) => {
      for (const c of changes) for (const n of c.addedNodes) if ((c.target as Element).closest("[role=status],[role=alert]") !== null || (n instanceof Element && n.getAttribute("role") !== null)) w.__said.push(words(n));
    }).observe(document.body, { childList: true, subtree: true });
  });
  return p;
}

/** The app goes to the back and comes to the front [ms] later; returns the calls the page then made. */
async function comeBack(p: PhonePage, ms: number, now?: string): Promise<unknown[]> {
  const before = (await p.native()).length;
  const show = (visibility: string) =>
    p.page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, visibility);
  await show("hidden");
  assert.equal((await p.native()).length, before, "nothing is asked for on going away");
  if (now === undefined) await p.page.clock.runFor(ms);
  else await p.page.clock.setSystemTime(new Date(now));
  assert.equal((await p.native()).length, before, "nothing is on a timer");
  await show("visible");
  await settle(p);
  return (await p.native()).slice(before).map((c) => c[1]);
}

const set = (p: PhonePage, answers: Record<string, unknown>, hold: string[] = []): Promise<void> =>
  p.page.evaluate(([a, h]) => {
    const w = window as unknown as StandIn;
    Object.assign(w.__answers, a);
    w.__hold = h;
  }, [answers, hold] as const);

const release = (p: PhonePage): Promise<void> =>
  p.page.evaluate(() => {
    const w = window as unknown as StandIn;
    (w.__held ?? []).splice(0).forEach((answer) => answer());
  });

test("back at the front: the list is read each time, and a sync comes first when a minute has passed and none is unanswered", async () => {
  const p = await loaded();
  try {
    assert.deepEqual(await comeBack(p, 59_000), ["listClasses"]);
    assert.deepEqual(await comeBack(p, 1_000), ["syncNow", "listClasses"], "a minute after the load's");
    assert.deepEqual(await comeBack(p, 30_000), ["listClasses"], "counted from the last one asked for");
    // One that is not answered yet: no other, however long it takes.
    await set(p, {}, ["syncNow"]);
    assert.deepEqual(await comeBack(p, 30_000), ["syncNow", "listClasses"]);
    assert.deepEqual(await comeBack(p, 600_000), ["listClasses"]);
    await release(p);
    await settle(p);
    await set(p, {});
    assert.deepEqual(await comeBack(p, 0), ["syncNow", "listClasses"]);
    assert.deepEqual(await comeBack(p, 0, "2020-01-01T00:00:00Z"), ["syncNow", "listClasses"], "a clock set back");
    assert.deepEqual(await comeBack(p, 0), ["listClasses"]);
    assert.deepEqual(p.errors, []);
  } finally {
    await p.close();
  }
});

test("a locked phone shows its classes again by itself after it is unlocked", async () => {
  const p = await loaded(UNREADABLE);
  try {
    assert.equal((await seen(p)).plates.length, 1);
    await set(p, { listClasses: { ...SYNCED, status: "waiting" } });
    assert.deepEqual(await comeBack(p, 5_000), ["listClasses"]);
    const s = await seen(p);
    assert.deepEqual([s.line, s.plates, s.rows.length], ["Sync is waiting", [], 2]);
  } finally {
    await p.close();
  }
});

test("a read with the same words says nothing again and leaves the keys as they are; another word is said once", async () => {
  for (const answer of [SYNCED, { ...SYNCED, incomplete: true }, UNREADABLE, { classes: [TEMPO], status: "expired", incomplete: true }]) {
    const p = await loaded(answer);
    try {
      const said = () => p.page.evaluate(() => (window as unknown as StandIn).__said.splice(0));
      const focused = answer === UNREADABLE ? "unpair" : "open_class";
      await p.page.locator(`[data-action=${focused}]`).first().focus();
      await comeBack(p, 60_000);
      assert.deepEqual(await said(), []);
      assert.equal(await p.page.evaluate(() => (document.activeElement as HTMLElement).dataset.action), focused);
      await set(p, { listClasses: { classes: [TEMPO], status: "offline" } });
      await comeBack(p, 1_000);
      assert.deepEqual((await said()).filter((w) => w !== ""), ["Offline"]);
    } finally {
      await p.close();
    }
  }
});
