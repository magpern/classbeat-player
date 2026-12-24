// A screen reader is told each event once (issue #1295), on the real pages in headless Chrome: the
// class list, the presenter window and the room window. Every live region of a page is listened to
// from before its own script, whatever it is (a status, an alert, an `output`), so that a second
// saying of the same words anywhere would show. The pages' timers are on a fake clock; no network.
// Needs `npm run build`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { createController } from "../../src/main/controller.ts";
import { fieldsView, MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { MusicNotice } from "../../src/core/music-files/music-notice.ts";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { CONVERTER_FIXTURES } from "../unit/fixtures.ts";
import { SYNCED, row, view } from "../unit/list-fixtures.ts";
import { APP_DIR, launchChrome, openList } from "./page.ts";
import { frameOf, on, openRoom, SITE } from "./room-page.ts";

/** Keeps every non-empty text a live region is given, in order. What the document's HTML holds is in it too, so a test drops what it finds at the opening. */
const LISTEN = `
  window.__told = [];
  const LIVE = "[role=status], [role=alert], [aria-live]:not([aria-live=off]), output:not([role=none]):not([aria-live=off])";
  const tell = (e) => {
    if (e.closest("[hidden]")) return;
    const words = (e.textContent ?? "").replace(/\\u00a0$/, "").trim();
    if (words !== "") window.__told.push(words);
  };
  new MutationObserver((changes) => {
    const seen = new Set();
    for (const c of changes) {
      const t = c.target.nodeType === 1 ? c.target : c.target.parentElement;
      const region = t?.closest(LIVE);
      if (region) seen.add(region);
      for (const n of c.addedNodes) if (n.nodeType === 1) for (const e of [n, ...n.querySelectorAll(LIVE)]) if (e.matches(LIVE)) seen.add(e);
    }
    seen.forEach(tell);
  }).observe(document, { childList: true, characterData: true, subtree: true });
`;
const listen = (page: Page): Promise<unknown> => page.addInitScript(LISTEN);
const told = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __told: string[] }).__told.splice(0));

let browser: Browser;
before(async () => {
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

test("class list: a music search that failed is told once, not again as it is drawn again, and again when it fails again", async () => {
  const hill = row("Hill repeats", 1, { source: "local", songs: 11 });
  const files = (failed: boolean, phase: "idle" | "finding" = "idle") => ({ id: hill.id, hash: hill.hash, phase, held: phase !== "idle", total: 11, missing: [{ title: "Neon Avenue", artist: "The Midnight Parade", fileName: "a.mp3" }], searched: false, failed });
  const show = (failed: boolean, phase?: "finding") => view({ rows: [hill], sync: SYNCED, files: [files(failed, phase)] });
  const o = await openList(browser, [1280, 800], show(false), "reduce", null, async (page) => {
    await page.clock.install();
    await listen(page);
  });
  try {
    const next = async (v: ReturnType<typeof show>): Promise<string[]> => {
      await o.setView(v);
      await o.page.clock.runFor(8_000);
      return (await told(o.page)).filter((w) => w.includes("could not be searched"));
    };
    await told(o.page);
    assert.equal(await o.page.textContent("#spoken"), "", "nothing for what the page opens on");
    const said = await next(show(true));
    assert.equal(said.length, 1, `once: ${said.join(" | ")}`);
    assert.deepEqual(await next(show(true)), [], "the same view again");
    await next(show(false, "finding"));
    assert.equal((await next(show(true))).length, 1, "it failed again");
    assert.deepEqual(o.errors, []);
  } finally {
    await o.close();
  }
});

test("class list: Swedebeat's 'connect again' plate is told once", async () => {
  const rows = [row("Friday party ride", 1, { source: "swedebeat", songs: 8 })];
  const fields = fieldsView([{ name: "username", secret: false }, { name: "password", secret: true }]);
  const show = (needsReconnect: boolean) => view({ rows, sync: SYNCED, mix: { ...MIX_DISABLED, state: "signed_out", fields, needsReconnect } });
  const o = await openList(browser, [1280, 800], show(false), "reduce", null, async (page) => {
    await page.clock.install();
    await listen(page);
  });
  try {
    await told(o.page);
    for (let i = 0; i < 3; i++) {
      await o.setView(show(true));
      await o.page.clock.runFor(8_000);
    }
    const said = (await told(o.page)).filter((w) => w.includes("needs you to connect again"));
    assert.equal(said.length, 1, `once: ${said.join(" | ")}`);
  } finally {
    await o.close();
  }
});

const STOPPED: MusicNotice = { line: "Manual clock, music stopped", detail: "Neon Avenue could not be played", plate: { headline: "The music stopped", body: "Neon Avenue could not be read. The clock keeps running." } } as MusicNotice;
const CLASS = readFileSync(join(CONVERTER_FIXTURES, "class-30min-spotify-playlist.expected.json"), "utf8");
/** A class open and not started, with what the music files lines say. */
const snapshot = (music: MusicNotice | null): Snapshot => {
  const c = createController(() => 1000);
  c.open("class.json", CLASS, null);
  return { ...c.snapshot(), music, loadId: 1 };
};

/** The presenter window, its shell answering only the snapshot; `push` is the shell's update. */
async function presenter(state: Snapshot): Promise<{ page: Page; push(s: Snapshot): Promise<void>; close(): Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript("globalThis.__name = (f) => f;");
  await context.addInitScript(`
    window.__state = ${JSON.stringify(state)};
    window.player = new Proxy({}, { get: (_, k) => {
      if (k === "then") return undefined;
      if (k === "getState") return () => Promise.resolve(window.__state);
      if (k === "onUpdate") return (cb) => { window.__push = cb; };
      return () => new Promise(() => {});
    } });
  `);
  const page = await context.newPage();
  await page.clock.install();
  await listen(page);
  await page.goto(`file://${join(APP_DIR, "dist", "presenter.html")}`);
  await page.waitForFunction(() => (window as unknown as { __push?: unknown }).__push !== undefined);
  await page.clock.runFor(500);
  return {
    page,
    push: async (s) => {
      await page.evaluate((x) => (window as unknown as { __push: (s: unknown) => void }).__push(x), s);
      await page.clock.runFor(200);
    },
    close: () => context.close(),
  };
}

test("presenter: the plate of music that stopped is told once however often it is drawn", async () => {
  const p = await presenter(snapshot(null));
  try {
    await told(p.page);
    assert.equal(await p.page.textContent("#spoken"), "", "nothing for what the window opens on");
    for (let i = 0; i < 5; i++) await p.push(snapshot(STOPPED));
    await p.page.clock.runFor(20_000);
    for (let i = 0; i < 5; i++) await p.push(snapshot(STOPPED));
    const said = (await told(p.page)).filter((w) => w.includes("The music stopped"));
    assert.equal(said.length, 1, `once: ${said.join(" | ")}`);
  } finally {
    await p.close();
  }
});

test("presenter: a window opened on a stopped song says nothing of it", async () => {
  const p = await presenter(snapshot(STOPPED));
  try {
    await told(p.page);
    for (let i = 0; i < 5; i++) await p.push(snapshot(STOPPED));
    await p.page.clock.runFor(20_000);
    assert.deepEqual([await told(p.page), await p.page.textContent("#spoken")], [[], ""]);
  } finally {
    await p.close();
  }
});

test("room window: 'New code' is told once for each new code, and never the code", async () => {
  const r = await openRoom(browser, { size: [1280, 720], frame: frameOf("before-start"), remote: on(), reducedMotion: true, init: LISTEN });
  try {
    await told(r.page);
    for (const code of ["BCDF-GHJK", "LMNP-QRST"]) {
      await r.pushRemote({ slot: "on", joinCode: code, phones: 0, reconnecting: false, site: SITE });
      await r.run(3_000);
      assert.deepEqual(await told(r.page), ["New code"], code);
      // Its plate goes; nothing is said for that.
      await r.run(12_000);
      assert.deepEqual(await told(r.page), []);
    }
  } finally {
    await r.close();
  }
});

const FILE_ERROR = { message: "This class file is not valid.", fileName: "broken.class.json", details: ["One thing is wrong"] };

test("class list: a file that fails again is told again; with the same view it is not", async () => {
  const first = view({ rows: [row("Hill repeats", 1)], sync: SYNCED });
  const failed = (fileErrorNo: number) => ({ ...first, fileError: FILE_ERROR, fileErrorNo });
  const o = await openList(browser, [1280, 800], first, "reduce", null, async (page) => {
    await page.clock.install();
    await listen(page);
  });
  try {
    await told(o.page);
    const next = async (v: ReturnType<typeof failed>): Promise<string[]> => {
      await o.setView(v);
      await o.page.clock.runFor(8_000);
      return (await told(o.page)).filter((w) => w.includes("not valid"));
    };
    assert.equal((await next(failed(1))).length, 1);
    assert.equal((await next(failed(1))).length, 0);
    assert.equal((await next(failed(2))).length, 1, "it failed again");
  } finally {
    await o.close();
  }
});

test("class list: the Swedebeat form that stays open for its reason says it again", async () => {
  const rows = [row("Friday party ride", 1, { source: "swedebeat", songs: 8 })];
  const fields = fieldsView([{ name: "username", secret: false }, { name: "password", secret: true }]);
  const o = await openList(browser, [1280, 800], view({ rows, sync: SYNCED, mix: { ...MIX_DISABLED, state: "signed_out", fields } }), "reduce", null, async (page) => {
    await page.clock.install();
    await listen(page);
  });
  try {
    await o.page.click('[data-action="mix-connect"]');
    await told(o.page);
    for (const press of [1, 2]) {
      await o.page.click('[data-action="mix-submit"]');
      await o.page.clock.runFor(8_000);
      const said = (await told(o.page)).filter((w) => w.startsWith("Type your username and password"));
      assert.equal(said.length, 1, `press ${press}: ${said.join(" | ")}`);
    }
  } finally {
    await o.close();
  }
});

const UPDATE = { kind: "up to date", current: "0.1.0", latest: "0.1.0", notice: null, checked: true, auto: true, prereleases: false };
const NEWER = { ...UPDATE, kind: "newer", latest: "0.2.0", notice: "0.2.0" };

test("Settings: a found version is told once, the class list out of sight says nothing, and nothing is said late on the way back", async () => {
  const hill = row("Hill repeats", 1);
  const listed = (status: "synced" | "syncing" | "offline") => view({ rows: [hill], sync: { ...SYNCED, status } });
  const o = await openList(browser, [1280, 800], listed("synced"), "reduce", UPDATE, async (page) => {
    await page.clock.install();
    await listen(page);
  });
  try {
    const run = async (): Promise<string[]> => {
      await o.page.clock.runFor(12_000);
      return told(o.page);
    };
    await run();
    await o.page.click("#settings-key");
    assert.deepEqual(await run(), [], "Settings as it opens");
    await o.page.evaluate((v) => void ((window as unknown as { __update: unknown }).__update = v), NEWER);
    const found = await run();
    assert.equal(found.length, 1, found.join(" | "));
    assert.match(found[0]!, /^Newer version available\. Version 0\.2\.0/);
    for (const status of ["syncing", "offline"] as const) {
      await o.setView(listed(status));
      assert.deepEqual(await run(), [], `the hidden list, ${status}`);
    }
    await o.page.click("#settings-back");
    assert.deepEqual(await run(), [], "back: neither the version again nor what the list did meanwhile");
    await o.setView(listed("synced"));
    assert.deepEqual(await run(), ["Up to date"], "the list is heard again");
  } finally {
    await o.close();
  }
});

test("presenter: a file that fails again, and a second resync with the same words, are told again", async () => {
  const base = snapshot(null);
  const link = (announcementUntil: number) => ({ mode: "following", available: true, unavailable: false, noReading: null, state: "Locked", guessing: false, songIndex: 0, held: false, playing: true, holdRemainingMs: null, candidates: [], announcement: "resynced, 8 s back", announcementUntil, canUndo: true, plannedCrossfadeMs: 0, measuredCrossfadeMs: null, crossfadeDiffers: false, classRemainingMs: 1000, playlistNotLoaded: false }) as Snapshot["link"];
  const p = await presenter(base);
  try {
    await told(p.page);
    const next = async (s: Snapshot, words: string): Promise<number> => {
      for (let i = 0; i < 3; i++) await p.push(s);
      await p.page.clock.runFor(12_000);
      return (await told(p.page)).filter((w) => w === words).length;
    };
    const failed = (nth: number): Snapshot => ({ ...base, error: { message: FILE_ERROR.message, details: [], nth } });
    assert.equal(await next(failed(0), FILE_ERROR.message), 1);
    assert.equal(await next(failed(1), FILE_ERROR.message), 1, "it failed again");
    assert.equal(await next({ ...base, link: link(1) }, "resynced, 8 s back"), 1);
    assert.equal(await next({ ...base, link: link(2) }, "resynced, 8 s back"), 1, "another resync");
  } finally {
    await p.close();
  }
});
