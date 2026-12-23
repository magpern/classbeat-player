// The phone's instructor list when a class could not be loaded (issue #1124, docs/design/class-list.md,
// "The phone's class list (Android)") in headless Chrome, built as shipped, on the bridge stand-in: the
// "List incomplete" status row and detail line, the older-copy line on a row, and the states that show
// no cue. Pictures at the app's sizes go to screenshots/ (390x844 and 844x390); every size is checked
// for sideways scroll. No device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { INCOMPLETE_LINE, INCOMPLETE_NO_CLASSES, INCOMPLETE_WITH_CLASSES, NOT_UPDATED } from "../../src/modes/classes.ts";
import { buildSite, launchChrome, openPhonePage, shoot } from "./phone-page.ts";

const ROW = (n: number, title: string, minutes: number, songs: number) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, title, minutes, songs });
const TEMPO = ROW(1, "Tempo builder", 45, 11);
const HILL = ROW(2, "Hill repeats", 50, 12);
const SIZES: readonly (readonly [number, number])[] = [[390, 844], [844, 390], [360, 640], [640, 360]];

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

interface Seen {
  line: string;
  lineClass: string;
  detail: string | null;
  rows: string[];
  plate: boolean;
  plateDetail: string | null;
}

/** Opens the instructor page with [list] answered to listClasses and syncNow, and reads what it shows. */
async function states(list: unknown, shot?: string): Promise<Seen[]> {
  const seen: Seen[] = [];
  for (const size of SIZES) {
    const p = await openPhonePage(browser, site.dir, "instructor.html", size, { listClasses: list, syncNow: list });
    try {
      // The saved list is asked for, then a sync; both answers have been shown once the second call is made.
      await p.page.waitForFunction(() => (window as unknown as { __native: unknown[][] }).__native.some((c) => c[1] === "syncNow"));
      await p.page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
      const read = await p.page.evaluate(() => {
        const line = document.querySelector<HTMLElement>(".status [role=status]")!;
        const detail = document.querySelector<HTMLElement>("p.small[role=status]")!;
        return {
          line: line.hidden ? "" : line.textContent ?? "",
          lineClass: line.className,
          detail: detail.hidden ? null : detail.textContent,
          rows: [...document.querySelectorAll<HTMLElement>(".key.row")].map((r) => r.innerText.replace(/\n/g, " | ")),
          plate: document.querySelector(".plate") !== null,
          plateDetail: document.querySelector(".plate .dt")?.textContent ?? null,
          after: detail.previousElementSibling?.className ?? "",
        };
      });
      assert.ok((await p.page.evaluate(() => document.documentElement.scrollWidth)) <= size[0], `no sideways scroll at ${size}`);
      assert.deepEqual(p.errors, []);
      assert.deepEqual(p.external, []);
      // The detail line sits under the status row, or under the plate when there is one.
      if (read.detail !== null) assert.equal(read.after, read.plate ? "plate" : "status", "the detail line's place");
      if (shot !== undefined && (size[0] === 390 || size[0] === 844)) await shoot(p.page, `${shot}-${size[0]}x${size[1]}`);
      seen.push(read);
    } finally {
      await p.close();
    }
  }
  return seen;
}

const only = (seen: Seen[]): Seen => {
  for (const s of seen) assert.deepEqual(s, seen[0]);
  return seen[0];
};

test("synced with classes: 'List incomplete' in place of 'Up to date', the rows still listed", async () => {
  const s = only(await states({ classes: [TEMPO, HILL], status: "synced", incomplete: true }, "class-list-incomplete"));
  assert.equal(s.line, INCOMPLETE_LINE);
  assert.equal(s.lineClass, "away");
  assert.equal(s.detail, INCOMPLETE_WITH_CLASSES);
  assert.equal(s.rows.length, 2);
  assert.ok(!s.rows.join().includes(NOT_UPDATED));
});

test("synced with no class: the no-classes words, and no row", async () => {
  const s = only(await states({ classes: [], status: "synced", incomplete: true }, "class-list-incomplete-empty"));
  assert.equal(s.line, INCOMPLETE_LINE);
  assert.equal(s.detail, INCOMPLETE_NO_CLASSES);
  assert.deepEqual(s.rows, []);
});

test("a genuinely empty list, and a list without the key, are the existing page", async () => {
  for (const list of [{ classes: [], status: "synced" }, { classes: [], status: "synced", incomplete: false }]) {
    const s = only(await states(list));
    assert.equal(s.line, "Up to date");
    assert.equal(s.lineClass, "ok");
    assert.equal(s.detail, null);
  }
});

test("expired: the plate in place of the status row, the detail line under it", async () => {
  const s = only(await states({ classes: [TEMPO], status: "expired", incomplete: true }, "class-list-expired-incomplete"));
  assert.equal(s.plate, true);
  assert.equal(s.line, "");
  assert.equal(s.detail, INCOMPLETE_WITH_CLASSES);
  assert.equal(s.plateDetail, "Pair again to get new and changed classes. Saved classes still play.");
  const none = only(await states({ classes: [], status: "expired", incomplete: true }, "app-instructor-start-expired-incomplete-empty"));
  assert.equal(none.detail, INCOMPLETE_NO_CLASSES);
  assert.equal(none.plateDetail, "Pair again to get your classes.");
  assert.deepEqual(none.rows, []);
});

test("expired with no class, the list complete: the plate says none is saved on this phone", async () => {
  const s = only(await states({ classes: [], status: "expired" }, "app-instructor-start-expired-empty"));
  assert.equal(s.plate, true);
  assert.equal(s.detail, null);
  assert.equal(s.plateDetail, "Pair again to get your classes. No classes are saved on this phone.");
  assert.deepEqual(s.rows, []);
  const some = only(await states({ classes: [TEMPO], status: "expired" }, "app-instructor-start-expired"));
  assert.equal(some.plateDetail, "Pair again to get new and changed classes. Saved classes still play.");
});

test("offline and waiting keep their own words, with the detail line", async () => {
  for (const [status, words] of [["offline", "Offline"], ["waiting", "Sync is waiting"]] as const) {
    const s = only(await states({ classes: [TEMPO], status, incomplete: true }));
    assert.equal(s.line, words);
    assert.equal(s.lineClass, "ok");
    assert.equal(s.detail, INCOMPLETE_WITH_CLASSES);
    assert.equal(only(await states({ classes: [], status, incomplete: true })).detail, INCOMPLETE_NO_CLASSES);
  }
});

test("syncing with no class shows no cue; with classes the rows words show", async () => {
  const none = only(await states({ classes: [], status: "syncing", incomplete: true }));
  assert.equal(none.line, "Syncing");
  assert.equal(none.detail, null);
  const some = only(await states({ classes: [TEMPO], status: "syncing", incomplete: true }));
  assert.equal(some.line, "Syncing");
  assert.equal(some.detail, INCOMPLETE_WITH_CLASSES);
});

test("unpaired and unavailable show no cue", async () => {
  for (const status of ["unpaired", "unavailable"] as const) {
    const s = only(await states({ classes: [], status, incomplete: true }));
    assert.equal(s.detail, null);
    assert.notEqual(s.line, INCOMPLETE_LINE);
  }
});

test("an older copy: the row carries one more line, the status stays 'Up to date', the key still opens the class", async () => {
  const list = { classes: [TEMPO, { ...HILL, notUpdated: true }], status: "synced" };
  const s = only(await states(list, "class-list-older-copy"));
  assert.equal(s.line, "Up to date");
  assert.equal(s.detail, null);
  assert.ok(!s.rows[0].includes(NOT_UPDATED));
  assert.equal(s.rows[1], `Hill repeats | 50 min · 12 songs | ${NOT_UPDATED}`);
  const p = await openPhonePage(browser, site.dir, "instructor.html", [390, 844], { listClasses: list, syncNow: list });
  try {
    await p.page.waitForSelector(".key.row");
    await p.page.locator(".key.row").nth(1).click();
    assert.match(p.page.url(), /room\.html\?id=00000000-0000-4000-8000-000000000002/);
  } finally {
    await p.close();
  }
});
