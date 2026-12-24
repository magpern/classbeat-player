// The companion's tries after a dropped connection (companion.md, "Not connected"), on the fake
// live process with Playwright's paused clock: after 1 s, then 2 s, then every 5 s; the waits start
// again only after a welcomed connection stayed up 10 s, so a server that welcomes and then closes
// at once is not tried every second (review N1 on #261).
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";

const TOKEN = `cbp_ctl_${SECRET43}`;
const STATE = examples("companion-state", "valid").find((e) => e.name.endsWith("/following-locked.json"))?.value;
const SLACK = 40;

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

async function until(test: () => boolean, what: string): Promise<void> {
  for (let k = 0; k < 100; k += 1) {
    if (test()) return;
    await sleep(20);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** The next try comes `wait` ms after the last close: not SLACK ms before it, and by SLACK ms after it. */
async function nextTryAfter(f: Fake, wait: number): Promise<void> {
  const n = f.live.urls.length;
  await f.page.clock.runFor(wait - SLACK);
  await sleep(150);
  assert.equal(f.live.urls.length, n, `no try before ${wait} ms`);
  await f.page.clock.runFor(2 * SLACK);
  await until(() => f.live.urls.length === n + 1, `a try at ${wait} ms`);
}

async function connected(): Promise<Fake> {
  const f = await openCompanion(browser, { width: 390, height: 844, stored: TOKEN, clock: true });
  await f.page.clock.runFor(100);
  f.live.send(STATE);
  await f.page.waitForSelector(".run .count");
  return f;
}

describe("companion tries again: the waits", () => {
  it("after 1 s, 2 s, then every 5 s while the connection cannot be made", async () => {
    const f = await connected();
    f.live.refuse = true;
    await f.live.close(1006);
    for (const wait of [1000, 2000, 5000, 5000, 5000]) await nextTryAfter(f, wait);
    await f.context.close();
  });

  it("a server that welcomes and then closes at once is not tried every second", async () => {
    const f = await connected();
    await f.live.close(1008);
    for (const wait of [1000, 2000, 5000, 5000]) {
      await nextTryAfter(f, wait);
      // The new connection's hello is answered with a welcome; the page reads it, then it is closed.
      await until(() => f.live.sent.length === f.live.urls.length, "the hello");
      await sleep(100);
      await f.live.close(1008);
    }
    await f.context.close();
  });

  it("a connection that stayed up 10 s starts the waits again from 1 s", async () => {
    const f = await connected();
    f.live.refuse = true;
    await f.live.close(1006);
    await nextTryAfter(f, 1000);
    await nextTryAfter(f, 2000);
    f.live.refuse = false;
    await nextTryAfter(f, 5000);
    await until(() => f.live.sent.length === 2, "the hello");
    await sleep(100);
    // Up and welcomed for 10 s, with states coming (no watchdog restart).
    for (let k = 1; k <= 5; k += 1) {
      await f.page.clock.runFor(2000);
      f.live.send({ ...(STATE as object), seq: 41 + k });
      await sleep(50);
    }
    await f.live.close(1006);
    await nextTryAfter(f, 1000);
    await f.context.close();
  });
});

describe("companion tries again: Try again now on a quiet connection (issue #1291)", () => {
  /** A welcomed connection with a computer that is in but sends nothing: the "Not connected" plate. */
  async function quiet(): Promise<Fake> {
    const f = await connected();
    f.live.refuse = true;
    await f.live.close(1006);
    await f.page.clock.runFor(11_000);
    await f.page.waitForSelector("[data-action=reconnect]");
    f.live.refuse = false;
    await f.page.clock.runFor(5000);
    await until(() => f.live.open && f.live.sent.length === 2, "a quiet connection");
    await sleep(100);
    return f;
  }
  const press = (f: Fake): Promise<void> => f.page.click("[data-action=reconnect]");

  it("drops it and connects anew at once; more presses open nothing for 5 s", async () => {
    const f = await quiet();
    const n = f.live.urls.length;
    await press(f);
    await until(() => f.live.urls.length === n + 1 && f.live.sent.length === 3, "a new connection and its hello");
    await sleep(100);
    for (let k = 0; k < 5; k += 1) await press(f);
    await f.page.clock.runFor(4000);
    await press(f);
    await sleep(150);
    assert.equal(f.live.urls.length, n + 1);
    assert.equal(await f.page.locator("[data-action=reconnect]").count(), 1, "the key stays");
    await f.page.clock.runFor(1100);
    await press(f);
    await until(() => f.live.urls.length === n + 2, "a press after 5 s");
    assert.ok(f.live.sent.every((t) => (JSON.parse(t) as { type: string }).type === "hello"), "nothing is sent again");
    await f.context.close();
  });

  it("with the server refusing, presses keep to one try each 5 s besides the usual waits", async () => {
    const f = await quiet();
    f.live.refuse = true;
    const n = f.live.urls.length;
    await press(f);
    await until(() => f.live.urls.length === n + 1, "the try");
    await sleep(100);
    for (let k = 0; k < 5; k += 1) await press(f);
    await sleep(150);
    assert.equal(f.live.urls.length, n + 1);
    await f.context.close();
  });
});

describe("companion tries again: the key says that it tries (issue #1302)", () => {
  const KEY = "[data-action=reconnect]";
  /** The key: its words, whether it is busy, whether it is the node first marked, and has the focus. */
  const key = (f: Fake): Promise<unknown> =>
    f.page.evaluate((sel) => {
      const b = document.querySelector<HTMLElement & { marked?: boolean }>(sel)!;
      return { words: b.innerText, busy: b.getAttribute("aria-busy"), same: b.marked === true, focused: document.activeElement === b, cursor: getComputedStyle(b).cursor };
    }, KEY);
  const idle = { words: "Try again now", busy: null, same: true, focused: true, cursor: "pointer" };
  const busy = { words: "Trying…", busy: "true", same: true, focused: true, cursor: "default" };

  for (const refuse of [true, false]) {
    it(`reads "Trying…" for 5 s after a press, in place (${refuse ? "no connection gets through" : "a quiet connection"})`, async () => {
      const f = await connected();
      f.live.refuse = true;
      await f.live.close(1006);
      await f.page.clock.runFor(11_000);
      await f.page.waitForSelector(KEY);
      f.live.refuse = refuse;
      if (!refuse) {
        await f.page.clock.runFor(5000);
        await until(() => f.live.open && f.live.sent.length === 2, "a quiet connection");
      }
      await f.page.evaluate((sel) => {
        const b = document.querySelector<HTMLElement & { marked?: boolean }>(sel)!;
        b.marked = true;
        b.focus();
      }, KEY);
      assert.deepEqual(await key(f), idle);
      // The region's words have had their time before the press: nothing new comes of it.
      await f.page.clock.runFor(4000);
      const region = (): Promise<string | null> => f.page.locator("#spoken").textContent();
      const before = await region();
      await f.page.keyboard.press("Enter");
      assert.deepEqual(await key(f), busy);
      await f.page.clock.runFor(4750);
      assert.deepEqual(await key(f), busy);
      const after = await region();
      assert.ok(after === before || after === "", `"${after}" was said`);
      await f.page.clock.runFor(500);
      assert.deepEqual(await key(f), idle);
      await f.context.close();
    });
  }
});
