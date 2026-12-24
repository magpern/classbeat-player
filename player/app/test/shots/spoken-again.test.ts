// The rare messages a screen reader is told (issue #1346), on the real pages in headless Chrome: a
// pairing that fails the same way after another press, a class file that does not open while Settings
// is up, a version found just before Settings is closed, and the presenter's presses and sensor
// failure. The pages' timers are on a fake clock; no network. Needs `npm run build`.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { NOTICE_TEXT } from "../../src/core/pairing/view.ts";
import type { ListView } from "../../src/core/list/view.ts";
import { createController } from "../../src/main/controller.ts";
import { SYNCED, row, view } from "../unit/list-fixtures.ts";
import { listen, presenter, told } from "./listen.ts";
import { APP_DIR, launchChrome, openList } from "./page.ts";
import type { Opened } from "./page.ts";

let browser: Browser;
before(async () => {
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

const open = (first: ListView, update: unknown = null): Promise<Opened> =>
  openList(browser, [1280, 800], first, "reduce", update, async (page) => {
    await page.clock.install();
    await listen(page);
  });
const run = async (page: Page, ms = 12_000): Promise<string[]> => {
  await page.clock.runFor(ms);
  return told(page);
};
const setUpdate = (page: Page, u: unknown): Promise<void> => page.evaluate((v) => void ((window as unknown as { __update: unknown }).__update = v), u);
const focused = (page: Page): Promise<string> => page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent || "");

const UNREACHABLE = NOTICE_TEXT.unreachable;
const listed = view({ rows: [row("Hill repeats", 1)], sync: SYNCED });
const notPaired = view({ rows: [], pairing: { state: "unpaired", message: UNREACHABLE } });
const ranOut = { ...listed, pairing: { state: "paired" as const, email: "a@example.org", deviceName: null, pairAgain: true } };

for (const [name, first, key, words] of [
  ["Pair this computer", notPaired, "pair", UNREACHABLE],
  ["Pair again", ranOut, "pair-again", "The pairing with a@example.org has run out"],
] as const) {
  test(`class list: '${name}' that fails the same way is said again, once, when the answer is painted`, async () => {
    const o = await open(first);
    try {
      // The shell's answer waits for the test: the press alone says nothing.
      await o.page.evaluate(() => {
        const w = window as unknown as { player: { startPairing(): Promise<unknown> }; __answer(): void };
        w.player.startPairing = () => new Promise((done) => (w.__answer = () => done(null)));
      });
      await run(o.page);
      for (const press of [1, 2]) {
        await o.page.click(`[data-action="${key}"]`);
        assert.deepEqual(await run(o.page), [], `press ${press}, no answer yet`);
        await o.page.evaluate(() => (window as unknown as { __answer(): void }).__answer());
        assert.deepEqual(await run(o.page), [words], `press ${press}, answered`);
        assert.deepEqual(await run(o.page), [], "drawn again");
      }
      assert.deepEqual(o.errors, []);
    } finally {
      await o.close();
    }
  });
}

test("class list: a pairing refused at once is said once, also when the page's own look lands before the press's", async () => {
  const before = view({ rows: [], pairing: { state: "unpaired", message: null } });
  const o = await open(before);
  try {
    // The refusal is there as soon as the press is answered, and the list view asked for then is held
    // back: the look the page takes every 0.5 s answers first.
    await o.page.evaluate((refused) => {
      const w = window as unknown as { player: { startPairing(): Promise<unknown>; listView(): Promise<unknown> }; __view: unknown; __release(): void };
      const look = w.player.listView;
      w.player.startPairing = () => {
        w.__view = refused;
        w.player.listView = () => {
          w.player.listView = look;
          return new Promise((done) => (w.__release = () => done(look())));
        };
        return Promise.resolve(null);
      };
    }, notPaired);
    await run(o.page);
    await o.page.click('[data-action="pair"]');
    const said = await run(o.page);
    await o.page.evaluate(() => (window as unknown as { __release(): void }).__release());
    assert.deepEqual([...said, ...(await run(o.page))], [UNREACHABLE]);
    assert.deepEqual(o.errors, []);
  } finally {
    await o.close();
  }
});

const failed = (base: ListView, fileErrorNo: number): ListView => ({ ...base, fileError: { message: "This class file is not valid.", fileName: "monday.json", details: ["One thing is wrong"] }, fileErrorNo });
const FILE_WORDS = "This class file is not valid. monday.json was not opened.";
const UPDATE = { kind: "up to date", current: "0.1.0", latest: "0.1.0", notice: null, checked: true, auto: true, prereleases: false };
const CHECKING = { ...UPDATE, kind: "checking" };
const NEWER = { ...UPDATE, kind: "newer", latest: "0.2.0", notice: "0.2.0" };
const NOTICE_WORDS = "Newer version available, 0.2.0";
const onSettings = (page: Page): Promise<boolean> => page.isVisible("#settings-app");

test("class list: a class file that does not open closes Settings, and the list says its plate", async () => {
  const o = await open(listed, UPDATE);
  try {
    await run(o.page);
    await o.page.click("#settings-key");
    await o.setView({ ...listed, sync: { ...SYNCED, status: "offline" } });
    assert.deepEqual(await run(o.page), [], "the hidden list");
    assert.equal(await onSettings(o.page), true, "a cancelled dialog changes nothing");
    for (const no of [1, 2]) {
      if (no === 2) {
        await o.page.click("#settings-key");
        await run(o.page);
        assert.equal(await onSettings(o.page), true, "the plate already there closes nothing");
      }
      await o.setView(failed({ ...listed, sync: { ...SYNCED, status: "offline" } }, no));
      assert.deepEqual(await run(o.page), [FILE_WORDS], `failure ${no}`);
      assert.equal(await onSettings(o.page), false);
      assert.equal(await o.page.isVisible('#file-slot [data-action="close"]'), true);
      assert.equal(await focused(o.page), "list");
    }
    assert.deepEqual(o.errors, []);
  } finally {
    await o.close();
  }
});

test("class list: with no list, the panel's primary button has the focus after a file failed on Settings", async () => {
  const empty = view({ rows: [], pairing: { state: "unpaired", message: null } });
  const o = await open(empty, UPDATE);
  try {
    await run(o.page);
    await o.page.click("#settings-key");
    await run(o.page);
    await o.setView(failed(empty, 1));
    assert.deepEqual(await run(o.page), [FILE_WORDS]);
    assert.equal(await focused(o.page), "Pair this computer");
  } finally {
    await o.close();
  }
});

/** Settings with a check under way: "Checking…" has the region for a few seconds, and the answer waits behind it. */
async function checking(): Promise<Opened> {
  const o = await open(listed, UPDATE);
  await run(o.page);
  await o.page.click("#settings-key");
  await setUpdate(o.page, CHECKING);
  assert.match((await run(o.page, 600)).join(), /^Checking/);
  await setUpdate(o.page, NEWER);
  assert.deepEqual(await run(o.page, 600), [], "waiting behind 'Checking'");
  return o;
}

test("class list: a version Settings received but did not say is said on the list, once", async () => {
  const o = await checking();
  try {
    await o.page.click("#settings-back");
    assert.deepEqual(await run(o.page), [NOTICE_WORDS]);
    await o.page.click("#settings-key");
    await run(o.page);
    await o.page.click("#settings-back");
    assert.deepEqual(await run(o.page), [], "told: not again");
    assert.deepEqual(o.errors, []);
  } finally {
    await o.close();
  }
});

test("class list: a version Settings said is not said on the list, also when Settings is closed right after the words", async () => {
  const o = await checking();
  try {
    // The shell stops answering, so nothing is drawn between the words and Back.
    await o.page.evaluate(() => {
      const w = window as unknown as { player: { updateStatus(): Promise<unknown> }; __poll(): Promise<unknown> };
      w.__poll = w.player.updateStatus;
      w.player.updateStatus = () => new Promise(() => {});
    });
    assert.match((await run(o.page)).join(), /^Newer version available\. Version 0\.2\.0/);
    await o.page.click("#settings-back");
    await o.page.evaluate(() => {
      const w = window as unknown as { player: { updateStatus(): Promise<unknown> }; __poll(): Promise<unknown> };
      w.player.updateStatus = w.__poll;
    });
    assert.deepEqual(await run(o.page), []);
  } finally {
    await o.close();
  }
});

test("class list: a file that fails closes Settings before the version was said; it is said when the notice comes into sight", async () => {
  const o = await checking();
  try {
    await o.setView(failed(listed, 1));
    assert.deepEqual(await run(o.page), [FILE_WORDS], "the plate hides the notice");
    await o.setView(listed);
    assert.deepEqual(await run(o.page), [NOTICE_WORDS]);
    assert.deepEqual(await run(o.page), []);
  } finally {
    await o.close();
  }
});

const PAIRING_STUB = `window.__bridge = (() => {
  const v = () => Promise.resolve({ state: "unpaired", message: ${JSON.stringify(UNREACHABLE)} });
  return { startPairing: v, pairingState: v };
})();`;

test("presenter: another press of 'Pair this computer' that fails the same way is said again", async () => {
  const c = createController(() => 1000);
  const p = await presenter(browser, c.snapshot(), PAIRING_STUB);
  try {
    await run(p.page);
    for (const press of [1, 2]) {
      await p.page.evaluate(() => (document.getElementById("pair") as HTMLButtonElement).click());
      assert.deepEqual(await run(p.page), [UNREACHABLE], `press ${press}`);
    }
  } finally {
    await p.close();
  }
});

test("sensors: a failure is said with the drawer open", async () => {
  const dir = mkdtempSync(join(tmpdir(), "spoken-sensors-"));
  const context = await browser.newContext({ reducedMotion: "reduce" });
  try {
    await build({ entryPoints: [join(APP_DIR, "test", "shots", "sensors-harness.ts")], outfile: join(dir, "sensors-harness.js"), bundle: true, platform: "browser", format: "iife", target: "chrome130", logLevel: "warning" });
    copyFileSync(join(APP_DIR, "dist", "presenter.css"), join(dir, "presenter.css"));
    writeFileSync(join(dir, "sensors.html"), readFileSync(join(APP_DIR, "src", "renderer", "presenter.html"), "utf8").replace("presenter.js", "sensors-harness.js"));
    await context.addInitScript("globalThis.__name = (f) => f;");
    const page = await context.newPage();
    await page.clock.install();
    await listen(page);
    await page.goto(`file://${join(dir, "sensors.html")}`);
    await run(page);
    const set = (failed: string | null): Promise<void> =>
      page.evaluate((f) => (window as unknown as { __fake: { set(p: unknown): void } }).__fake.set({ state: "choosing", devices: [], nearby: [], failed: f }), failed);
    await set(null);
    await run(page);
    assert.equal(await page.isVisible("#sensors-drawer"), true);
    await set("Polar H10");
    assert.deepEqual(await run(page), ["Could not connect to Polar H10. Check that it is awake."]);
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
