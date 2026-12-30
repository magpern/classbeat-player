// A press on the app's own pages counts though something above the key goes away at that moment, and
// reaches no key it was not aimed at (issue #1374; docs/design/app.md, "A press on the app's pages"),
// in headless Chrome, built as shipped, with real touches. And a class list that changes order keeps
// the part on the screen where it is. No device, no network, no account.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, CDPSession, Page } from "playwright-core";
import { buildSite, launchChrome, openPhonePage, type PhonePage, settle } from "./phone-page.ts";
import { LOST, Rider, WELCOME_AWAY } from "./rider-page.ts";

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

const SIZE = [390, 844] as const;
const PERCENTS = [100, 200] as const;

/** Two rendering steps in which every ResizeObserver made before has had its say; the page's clock is paused. */
const observed = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (let k = 0; k < 2; k++) {
      await new Promise<void>((done) => {
        const o = new ResizeObserver(() => {
          o.disconnect();
          done();
        });
        o.observe(document.body);
      });
    }
  });

/** The page's text at `percent` of its ordinary size, with the page fitted to it. */
async function atSize(page: Page, percent: number): Promise<void> {
  await page.evaluate((p) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`), percent);
  await observed(page);
  await settle(page);
  await observed(page);
}

/** A finger that stays down on the key `selector` while `meanwhile` happens, and goes up where it was. */
async function pressWhile(page: Page, selector: string, meanwhile: () => Promise<unknown>, edge: "top" | "bottom" = "bottom"): Promise<void> {
  const key = page.locator(selector);
  await key.evaluate((k) => k.scrollIntoView({ block: "center", behavior: "instant" }));
  await settle(page);
  const b = (await key.boundingBox())!;
  const at = { x: b.x + b.width / 2, y: edge === "top" ? b.y + 4 : b.y + b.height - 4 };
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await settle(page);
  await meanwhile();
  await settle(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await settle(page);
}

const asked = async (p: PhonePage, method: string): Promise<number> => (await p.native()).filter((c) => c[1] === method).length;

const CONTINUE = '[data-action="continue"]';
const SWITCH = '[data-action="switch_mode"]';

for (const percent of PERCENTS) {
  test(`at ${percent} %, "Continue" counts though the "Still in rider mode" plate goes with the press`, async () => {
    for (const edge of ["top", "bottom"] as const) {
      const r = await Rider.open(browser, site.dir, "web", SIZE, true, { askInstructorMode: { result: "notConfirmed" } });
      await r.page.fill("#rider-code", "KXPDRMTB");
      await atSize(r.page, percent);
      await r.tap("Switch to instructor mode");
      assert.equal(await r.page.locator(".plate").count(), 1);
      await atSize(r.page, percent);
      await pressWhile(r.page, CONTINUE, () => Promise.resolve(), edge);
      assert.equal(await r.page.locator("#rider-nickname").count(), 1, `${edge}: step 2 is up`);
      assert.equal(await asked(r.p, "askInstructorMode"), 1, `${edge}: the other key was not reached`);
      await r.close();
    }
  });

  test(`at ${percent} %, "Leave" counts though the "Reconnecting" plate above it goes away under the finger`, async () => {
    const r = await Rider.open(browser, site.dir, "web", SIZE, true);
    await r.join();
    await r.answer();
    await r.frame(WELCOME_AWAY);
    await r.closed(LOST);
    await r.run(1_000);
    await atSize(r.page, percent);
    assert.equal(await r.page.locator(".plate").count(), 1);
    await pressWhile(r.page, '[data-action="leave"]', async () => {
      await r.run(5_000);
      await r.frame(WELCOME_AWAY);
      // The press is under way: the page is as it was.
      assert.equal(await r.page.locator(".plate").count(), 1);
    });
    assert.equal(await r.page.locator("#rider-code").count(), 1, "left");
    await r.close();
  });

  test(`at ${percent} %, a class opens though the plate above the list goes away under the finger`, async () => {
    const p = await openList({ classes: ROWS, status: "expired" });
    await atSize(p.page, percent);
    await pressWhile(p.page, `#class-${ROWS[1]!.id}`, async () => {
      await newList(p, { classes: ROWS, status: "synced" });
      assert.equal(await p.page.locator(".plate").count(), 1, "nothing moves while the finger is down");
    });
    await p.page.waitForURL(new RegExp(`room\\.html\\?id=${ROWS[1]!.id}`), { timeout: 5_000 });
    await p.close();
  });

  test(`at ${percent} %, the list that changed under a press is drawn once the press is over`, async () => {
    const p = await openList({ classes: ROWS, status: "expired" });
    await atSize(p.page, percent);
    await pressWhile(p.page, '[data-action="unpair"]', () => newList(p, { classes: ROWS, status: "synced" }));
    await p.page.clock.runFor(1_000);
    assert.equal(await p.page.locator(".plate").count(), 0);
    assert.equal(await asked(p, "unpair"), 1);
    await p.close();
  });
}

// A scroll takes a press away, and it has no click: nothing is held back after it.
test("after a press that is cancelled the page is drawn", async () => {
  const p = await openList({ classes: ROWS, status: "expired" });
  const cdp = await p.page.context().newCDPSession(p.page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 600 }] });
  await settle(p.page);
  await newList(p, { classes: ROWS, status: "synced" });
  assert.equal(await p.page.locator(".plate").count(), 1);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await settle(p.page);
  assert.equal(await p.page.locator(".plate").count(), 0);
  await p.close();
});

test("a list held back by a press is dropped when a newer one is drawn under it", async () => {
  const p = await openList({ classes: ROWS, status: "synced" });
  await atSize(p.page, 200);
  await p.page.evaluate((id) => document.getElementById(`class-${id}`)!.scrollIntoView({ block: "start", behavior: "instant" }), ROWS[6]!.id);
  await settle(p.page);
  const cdp = await p.page.context().newCDPSession(p.page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 420 }] });
  await settle(p.page);
  // The pairing ran out: held back. Then it is well again, with a class less: only the rows change.
  await newList(p, { classes: ROWS, status: "expired" });
  await newList(p, { classes: ROWS.slice(0, -1), status: "synced" });
  await observed(p.page);
  assert.equal(await p.page.locator(".rows > button").count(), ROWS.length - 1, "drawn at once");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await p.page.clock.runFor(1_000);
  await settle(p.page);
  assert.equal(await p.page.locator(".rows > button").count(), ROWS.length - 1);
  assert.equal(await p.page.locator(".plate").count(), 0);
  await p.close();
});

// A finger may go up and no click come (a long press): what was held is drawn all the same.
test("after a press that goes up without a click the page is drawn, 500 ms later", async () => {
  const p = await openList({ classes: ROWS, status: "expired" });
  await p.page.evaluate(() => addEventListener("touchend", (e) => e.preventDefault(), { passive: false }));
  await pressWhile(p.page, '[data-action="unpair"]', () => newList(p, { classes: ROWS, status: "synced" }));
  assert.equal(await p.page.locator(".plate").count(), 1, "the click may still come");
  await p.page.clock.runFor(600);
  await settle(p.page);
  assert.equal(await p.page.locator(".plate").count(), 0);
  assert.equal(await asked(p, "unpair"), 0, "there was no click");
  await p.close();
});

test("a second finger that goes up does not end the first one's press", async () => {
  const p = await openList({ classes: ROWS, status: "expired" });
  const cdp = await p.page.context().newCDPSession(p.page);
  const [first, second] = [{ x: 195, y: 600, id: 0 }, { x: 195, y: 700, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
  await settle(p.page);
  await p.page.evaluate(() => addEventListener("pointerup", (e) => ((window as unknown as { __up: boolean }).__up = !e.isPrimary), { capture: true }));
  await newList(p, { classes: ROWS, status: "synced" });
  // Chrome lifts the finger a touchEnd lists; the first stays.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [second] });
  await settle(p.page);
  assert.equal(await p.page.evaluate(() => (window as unknown as { __up?: boolean }).__up), true, "the second finger went up");
  await p.page.clock.runFor(1_000);
  await settle(p.page);
  assert.equal(await p.page.locator(".plate").count(), 1, "the first finger is still down");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await settle(p.page);
  assert.equal(await p.page.locator(".plate").count(), 0);
  await p.close();
});

// What no page of the app does by itself, a browser may: the key that is under the finger as it goes up
// is then another one, and it does nothing.
test("a press whose key is moved away reaches no other key", async () => {
  const push = (page: Page): Promise<void> => page.evaluate(() => {
    const room = document.createElement("div");
    room.style.cssText = "height:120px;flex:none";
    document.querySelector(".act")!.prepend(room);
  });
  const r = await Rider.open(browser, site.dir, "web", SIZE, true);
  await pressWhile(r.page, SWITCH, () => push(r.page), "top");
  assert.equal(await asked(r.p, "askInstructorMode"), 0);
  assert.equal(await r.page.locator("#rider-nickname").count(), 0);
  await r.close();

  const p = await openList({ classes: ROWS, status: "synced" });
  await pressWhile(p.page, `#class-${ROWS[2]!.id}`, () => push(p.page), "top");
  await p.page.clock.runFor(1_000);
  assert.ok(p.page.url().includes("instructor.html"), "no other class opened");
  await p.close();
});

const ROWS = Array.from({ length: 14 }, (_, n) => ({ id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, title: `Class ${n + 10}`, minutes: 45, songs: 11, source: "none" }));

interface StandIn {
  __answers: Record<string, unknown>;
}

async function openList(reply: object): Promise<PhonePage> {
  const p = await openPhonePage(browser, site.dir, "instructor.html", SIZE, { listClasses: reply, syncNow: reply, unpair: { result: "cancelled" } }, "web", "", true);
  await settle(p.page);
  return p;
}

/** Native code's next list, read as when the app comes back to the front. */
async function newList(p: PhonePage, reply: object): Promise<void> {
  await p.page.evaluate((list) => {
    const w = window as unknown as StandIn;
    w.__answers.listClasses = list;
    document.dispatchEvent(new Event("visibilitychange"));
  }, reply);
  await settle(p.page);
}

/** Where each class's row is on the screen, of those of which some shows. */
const onScreen = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".rows > button")].map((e) => [e.id, e.getBoundingClientRect()] as const).filter(([, r]) => r.bottom > 0 && r.top < innerHeight).map(([id, r]) => [id, Math.round(r.top)])));

// A renamed class takes its new place in the list: one that was on the screen, or one above it.
const MOVES = [
  { what: "a row on the screen goes to the end", from: 5, to: ROWS.length - 1 },
  { what: "a row on the screen goes to the top", from: 5, to: 0 },
  { what: "a row above the screen goes to the end", from: 0, to: ROWS.length - 1 },
  { what: "a row below the screen goes to the top", from: ROWS.length - 1, to: 0 },
] as const;

for (const percent of PERCENTS) {
  test(`at ${percent} %, a renamed class changes place and the part of the list on the screen stays`, async () => {
    for (const { what, from, to } of MOVES) {
      const p = await openList({ classes: ROWS, status: "synced" });
      await atSize(p.page, percent);
      await p.page.evaluate((id) => document.getElementById(`class-${id}`)!.scrollIntoView({ block: "start", behavior: "instant" }), ROWS[4]!.id);
      await settle(p.page);
      const before = await onScreen(p.page);
      const moved = ROWS[from]!;
      const next = ROWS.filter((c) => c !== moved);
      next.splice(to, 0, { ...moved, title: "Class xx" });
      await newList(p, { classes: next, status: "synced" });
      const now = await onScreen(p.page);
      const stayed = Object.keys(before).filter((id) => id !== `class-${moved.id}`);
      // The rows on the moved one's far side close up or make room: the most that can stay do.
      // Within a pixel: rows stand at fractions of one. A row that loses its place moves by a row.
      const kept = stayed.filter((id) => Math.abs((now[id] ?? Infinity) - before[id]!) <= 1);
      const shifted = from >= 4 && from <= 6 ? stayed.filter((id) => (to > from) === (id > `class-${moved.id}`)) : [];
      assert.ok(kept.length >= Math.max(1, stayed.length - shifted.length), `${what}: ${JSON.stringify([before, now])}`);
      await p.close();
    }
  });
}
