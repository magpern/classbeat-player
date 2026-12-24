// "A sync moves nothing" on the phone's class list (issue #1209, docs/design/class-list.md), in headless Chrome,
// built as shipped, on the bridge stand-in: at every size of docs/design/app.md, in the Android app's page and the
// iOS app's, no key and no row has another place before, during and after a sync whose result changes nothing. And
// what a screen reader is given then. Pictures of each go to screenshots/. No device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { INCOMPLETE_LINE, INCOMPLETE_NO_CLASSES, INCOMPLETE_SOME, INCOMPLETE_WITH_CLASSES, NEEDS_NEWER, STATUS_WORDS, type Status } from "../../src/modes/classes.ts";
import { buildSite, INSIDE_INSETS, launchChrome, openPhonePage, type PhonePage, settle, shoot } from "./phone-page.ts";

const ROW = (n: number, title: string, minutes: number, songs: number) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, title, minutes, songs, source: "none" });
const ROWS = [ROW(1, "Hill repeats", 50, 12), ROW(2, "Tempo builder", 45, 11), ROW(3, "Thursday threshold", 42, 11)];
const SIZES: readonly (readonly [number, number])[] = [[390, 844], [844, 390], [360, 640], [360, 780], [640, 360], [768, 1024], [1024, 768], ...INSIDE_INSETS];
const LISTS = [
  { name: "rows", classes: ROWS, incomplete: false },
  { name: "rows-incomplete", classes: ROWS, incomplete: true },
  { name: "empty", classes: [], incomplete: false },
  { name: "empty-incomplete", classes: [], incomplete: true },
] as const;
type List = (typeof LISTS)[number];

interface StandIn {
  __answers: Record<string, unknown>;
  __hold: string[];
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

const answer = (list: Pick<List, "classes" | "incomplete">, status: Status) => ({ classes: list.classes, status, ...(list.incomplete ? { incomplete: true } : {}) });

async function open(first: unknown, size: readonly [number, number], platform: "web" | "ios" = "web"): Promise<PhonePage> {
  const p = await openPhonePage(browser, site.dir, "instructor.html", size, { listClasses: first, syncNow: first }, platform);
  await settle(p.page);
  // What a live region is given from now on, in order. Emptying one tells nothing.
  await p.page.evaluate(() => {
    const w = window as unknown as StandIn;
    w.__said = [];
    new MutationObserver((changes) => {
      for (const c of changes) {
        const region = (c.target as Element).closest("[role=status],[role=alert],[aria-live],output");
        for (const n of c.addedNodes) if (region !== null && n.textContent !== "") w.__said.push(n.textContent!);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  return p;
}

/** The app comes back to the front after more than a minute: a sync starts, and is not answered until `end`. */
async function start(p: PhonePage, during: unknown): Promise<void> {
  await p.page.clock.runFor(61_000);
  await p.page.evaluate((list) => {
    const w = window as unknown as StandIn;
    w.__answers.listClasses = list;
    w.__hold = ["syncNow"];
    document.dispatchEvent(new Event("visibilitychange"));
  }, during);
  await settle(p.page);
  assert.deepEqual((await p.native()).slice(-2).map((c) => c[1]), ["syncNow", "listClasses"], "a sync runs");
}

async function end(p: PhonePage, result: unknown): Promise<void> {
  await p.page.evaluate((list) => {
    const w = window as unknown as StandIn;
    w.__answers.syncNow = list;
    w.__held!.splice(0).forEach((release) => release());
  }, result);
  await settle(p.page);
}

/** The words, and where every key, row and line under the status row is. */
const seen = (p: PhonePage) =>
  p.page.evaluate(() => {
    const box = (e: Element) => {
      const { x, y, width, height } = e.getBoundingClientRect();
      return `${e.className} ${e.textContent}: ${[x, y, width, height].join(" ")}`;
    };
    return {
      line: document.querySelector(".status > span")!.textContent,
      detail: document.querySelector("p.detail")!.textContent,
      places: [...document.querySelectorAll("button, .swedebeat, .rows, .strip, p.small:not(.unsaid)")].map(box),
      height: document.documentElement.scrollHeight,
    };
  });

/** What was said, once every word waiting for the region has had its turn. */
async function said(p: PhonePage): Promise<string[]> {
  await p.page.clock.runFor(5_000);
  return p.page.evaluate(() => (window as unknown as StandIn).__said.splice(0));
}

for (const platform of ["web", "ios"] as const) {
  test(`no key and no row moves when a sync starts and ends, at every size, with rows and none, complete and not (${platform === "ios" ? "iOS" : "Android"})`, async () => {
    for (const list of LISTS) for (const size of SIZES) {
      const label = `${list.name} at ${size}`;
      const p = await open(answer(list, "synced"), size, platform);
      const shot = async (when: string): Promise<void> => {
        // The iOS app's page differs by its Swedebeat line only: the reference phone, each way up.
        if (platform === "web") await shoot(p.page, `class-list-still-${list.name}-${when}-${size[0]}x${size[1]}`);
        else if (size[0] === 390 || size[0] === 844) await shoot(p.page, `class-list-still-ios-${list.name}-${when}-${size[0]}x${size[1]}`);
      };
      try {
        const detail = !list.incomplete ? "" : list.classes.length > 0 ? INCOMPLETE_WITH_CLASSES : INCOMPLETE_NO_CLASSES;
        const first = await seen(p);
        assert.deepEqual([first.line, first.detail], [list.incomplete ? INCOMPLETE_LINE : "Up to date", detail], label);
        assert.equal(first.places.filter((x) => x.startsWith("key")).length, 2 + list.classes.length + (platform === "ios" ? 1 : 0), label);
        await shot("before");
        await start(p, answer(list, "syncing"));
        const during = await seen(p);
        assert.deepEqual(during, { ...first, line: "Syncing" }, `${label}, during`);
        await shot("during");
        // Said once: the word that changed, and never the detail again.
        assert.deepEqual(await said(p), ["Syncing"], label);
        await end(p, answer(list, "synced"));
        assert.deepEqual(await seen(p), first, `${label}, after`);
        await shot("after");
        assert.deepEqual(await said(p), [first.line], label);
        // Whatever the last sync ended with, the words change and nothing else does.
        for (const status of ["offline", "waiting"] as const) {
          await start(p, answer(list, "syncing"));
          await end(p, answer(list, status));
          assert.deepEqual(await seen(p), { ...first, line: STATUS_WORDS[status].line }, `${label}, ${status}`);
        }
        assert.ok((await p.page.evaluate(() => document.documentElement.scrollWidth)) <= size[0], label);
        assert.deepEqual([p.errors, p.external], [[], []]);
      } finally {
        await p.close();
      }
    }
  });
}

test("the first sync over a saved list with no class, incomplete, says so too, once", async () => {
  const none = LISTS[3];
  const p = await open(answer(none, "syncing"), [390, 844]);
  try {
    const s = await seen(p);
    assert.deepEqual([s.line, s.detail], ["Syncing", INCOMPLETE_NO_CLASSES]);
    assert.deepEqual(await said(p), []);
  } finally {
    await p.close();
  }
});

test("a plate that is shown stays, with every key, when a sync starts and ends", async () => {
  for (const status of ["expired", "unavailable"] as const) for (const size of SIZES) {
    const list = answer(status === "expired" ? LISTS[1] : LISTS[2], status);
    const p = await open(list, size);
    try {
      const first = await seen(p);
      await start(p, list);
      assert.deepEqual(await seen(p), first, `${status} at ${size}`);
      await end(p, list);
      assert.deepEqual(await seen(p), first, `${status} at ${size}`);
      assert.deepEqual(await said(p), []);
    } finally {
      await p.close();
    }
  }
});

test("up to date with three classes fits with no scroll and every key inside the window, at every size", async () => {
  for (const size of SIZES) {
    const p = await open(answer(LISTS[0], "synced"), size);
    try {
      const fits = await p.page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        keys: [...document.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).every((r) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.height >= 64),
      }));
      assert.deepEqual(fits, { height: size[1], keys: true }, `${size}`);
    } finally {
      await p.close();
    }
  }
});

/** The live regions a screen reader has now, with their words, from the browser's own accessibility tree. */
async function regions(p: PhonePage): Promise<string[]> {
  interface Node { nodeId: string; ignored: boolean; role?: { value: string }; name?: { value: string }; childIds?: string[] }
  const cdp = await p.page.context().newCDPSession(p.page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as unknown as { nodes: Node[] };
  await cdp.detach();
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const words = (n: Node): string => (n.role?.value === "StaticText" ? n.name?.value ?? "" : (n.childIds ?? []).map((id) => byId.get(id)).map((c) => (c === undefined ? "" : words(c))).join(""));
  return nodes.filter((n) => !n.ignored && n.role?.value === "status").map(words);
}

test("when a plate goes away the status word is written into a region the screen reader already has", async () => {
  const back = answer({ classes: ROWS, incomplete: true }, "synced");
  for (const status of ["expired", "unavailable"] as const) {
    const p = await open({ classes: [], status }, [390, 844]);
    try {
      assert.deepEqual(await regions(p), [""], "the one region is there, with no words, beside the plate");
      assert.equal(await p.page.locator(".plate").count(), 1);
      // At each write the region is the one the page was opened with, in the document and not hidden.
      await p.page.evaluate(() => {
        const w = window as unknown as StandIn & { __shown: boolean[] };
        w.__shown = [];
        const first = document.getElementById("spoken")!;
        new MutationObserver((changes) => {
          for (const c of changes) if ([...c.addedNodes].some((n) => n.textContent !== "")) w.__shown.push(c.target === first && first.isConnected && !first.hidden && first.getClientRects().length > 0);
        }).observe(first, { childList: true });
      });
      await start(p, back);
      assert.deepEqual(await said(p), [INCOMPLETE_LINE, INCOMPLETE_WITH_CLASSES]);
      assert.deepEqual(await p.page.evaluate(() => (window as unknown as { __shown: boolean[] }).__shown), [true, true]);
      assert.deepEqual(await regions(p), [INCOMPLETE_WITH_CLASSES]);
      assert.deepEqual([(await seen(p)).line, (await seen(p)).detail], [INCOMPLETE_LINE, INCOMPLETE_WITH_CLASSES]);
      assert.equal(await p.page.locator(".plate").count(), 0);
    } finally {
      await p.close();
    }
  }
});

test("beside a class that needs a newer player, or one this app refuses, nothing says that the classes still play", async () => {
  const newer = { ...ROWS[2], source: "a later source" };
  const refused = { ...ROWS[2], source: "swedebeat" };
  for (const [name, row, platform, plays] of [["needs-newer", newer, "web", false], ["refused", refused, "ios", false], ["swedebeat", refused, "web", true]] as const) {
    for (const status of ["synced", "expired"] as const) for (const size of SIZES) {
      const p = await open({ classes: [ROWS[0], row], status, incomplete: true }, size, platform);
      try {
        assert.equal((await seen(p)).detail, plays ? INCOMPLETE_WITH_CLASSES : INCOMPLETE_SOME, `${name} ${status} ${size}`);
        const plate = await p.page.locator(".plate .dt").allTextContents();
        assert.deepEqual(plate, status === "synced" ? [] : [`Pair again to get new and changed classes.${plays ? " Saved classes still play." : ""}`]);
        const second = (await p.page.locator(".key.row").nth(1).innerText()).split("\n");
        if (name === "needs-newer") assert.deepEqual(second, [newer.title, NEEDS_NEWER]);
        assert.ok((await p.page.evaluate(() => document.documentElement.scrollWidth)) <= size[0]);
        if (!plays && (size[0] === 390 || size[0] === 844)) await shoot(p.page, `class-list-${name}-${status}-incomplete-${size[0]}x${size[1]}`);
      } finally {
        await p.close();
      }
    }
  }
});

test("the plate for a class that did not open is said once, though the page opens on it; a reload says nothing", async () => {
  // Kept from before the page's own script: what the region holds as the document is ready, and every word given to it.
  const setup = `window.__told = [];
    document.addEventListener("DOMContentLoaded", () => {
      const region = document.getElementById("spoken");
      window.__atOpen = region.textContent;
      new MutationObserver(() => region.textContent && window.__told.push(region.textContent)).observe(region, { childList: true });
    });`;
  const list = answer(LISTS[0], "synced");
  const p = await openPhonePage(browser, site.dir, "instructor.html#class-missing", [390, 844], { listClasses: list, syncNow: list }, "web", setup);
  const heard = () => p.page.evaluate(() => (window as unknown as { __told: string[] }).__told.splice(0));
  try {
    await settle(p.page);
    await p.page.clock.runFor(30_000);
    assert.equal(await p.page.evaluate(() => (window as unknown as { __atOpen: string }).__atOpen), "");
    assert.equal(await p.page.locator(".plate").count(), 1);
    assert.deepEqual(await heard(), ["That class is not here. It may have been deleted."]);
    await p.page.reload();
    await settle(p.page);
    await p.page.clock.runFor(30_000);
    assert.equal(await p.page.locator(".plate").count(), 0);
    assert.deepEqual(await heard(), []);
    assert.deepEqual(p.errors, []);
  } finally {
    await p.close();
  }
});
