// TEMP-TRACE
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import type { ElectronApplication, Page } from "playwright-core";
import { toneWav } from "../../src/main/mix/test-mix.ts";
import { document as baseDocument, ID_A } from "../unit/sync-fixtures.ts";
import { closeApp, launch, sleep } from "./launch.ts";
import { startBackend } from "./room-backend.ts";
import { onPage, theRoom } from "./room-helpers.ts";

const SONG_MS = 8_000;
const FILE_MS = SONG_MS + 800;
const FILES = [Buffer.from(toneWav(FILE_MS)), Buffer.concat([Buffer.from(toneWav(FILE_MS)), Buffer.from("second")])];
function localClass(): Record<string, unknown> {
  const doc = baseDocument("Trace");
  doc.format_version = "1.4";
  (doc.class as Record<string, unknown>).length_ms = 2 * SONG_MS;
  doc.music = { source: "local", design_crossfade_ms: 2_000, song_timing: "estimated" };
  doc.totals = { length_ms: 2 * SONG_MS, time_in_zone_ms: { "1": SONG_MS, "2": 0, "3": SONG_MS, "4": 0, "5": 0 } };
  doc.intervals = [
    { start_ms: 0, length_ms: SONG_MS, zone: 1, cadence: { from: 80, to: 90 }, position: "seated", cue: "Easy" },
    { start_ms: SONG_MS, length_ms: SONG_MS, zone: 3, cadence: { from: 90, to: 100 }, position: "seated", cue: "Steady" },
  ];
  doc.songs = FILES.map((b, k) => ({ title: `Song ${k + 1}`, artist: "Tone", length_ms: FILE_MS, start_ms: k * SONG_MS, end_ms: (k + 1) * SONG_MS, ids: { local_file: { sha256: createHash("sha256").update(b).digest("hex"), size_bytes: b.length, file_name: `tone-${k + 1}.wav` } } }));
  return doc;
}
const musicDir = mkdtempSync(join(tmpdir(), "player-e2e-trace-"));
let server: Server;
let app: ElectronApplication;
let page: Page;
before(async () => {
  mkdirSync(join(musicDir, "sub"));
  FILES.forEach((b, k) => writeFileSync(join(musicDir, "sub", `any-name-${k}.wav`), b));
  let origin: string;
  ({ server, origin } = await startBackend(localClass()));
  ({ app, page } = await launch({ page: "list", args: ["--test-memory-keychain"], env: { PLAYER_BACKEND_ORIGIN: origin } }));
  await app.evaluate(({ shell, dialog, app: electronApp }, folder) => {
    shell.openExternal = async () => undefined;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    const g = globalThis as unknown as { __tr: string[] };
    g.__tr = [];
    g.__tr.push(`${Date.now()} cpus ${String((process.versions as Record<string, string>).electron)} n=${String(require("node:os").cpus().length)}`);
    setInterval(() => g.__tr.push(`${Date.now()} cpu ${electronApp.getAppMetrics().map((m) => `${m.type}:${m.name ?? ""}=${Math.round(m.cpu.percentCPUUsage)}`).join(" ")}`), 1000);
    let last = Date.now();
    setInterval(() => {
      const n = Date.now();
      if (n - last > 400) g.__tr.push(`${n} loop-lag ${n - last}`);
      last = n;
    }, 50);
  }, musicDir);
}, { timeout: 120_000 });
after(async () => {
  await closeApp(app);
  server?.closeAllConnections();
  server?.close();
}, { timeout: 60_000 });
const mark = (what: string): Promise<void> => app.evaluate((_, w) => { (globalThis as unknown as { __tr: string[] }).__tr.push(`${Date.now()} TEST ${w}`); }, what);
test("trace the Start check", { timeout: 120_000 }, async () => {
  await page.waitForSelector('#app[data-body="not-paired"]');
  await page.locator('[data-action="pair"]').first().click();
  await page.waitForSelector(`#list [data-id="${ID_A}"]`, { timeout: 30_000 });
  await page.evaluate((id) => (window as unknown as { player: { findMusicFiles(i: string): Promise<unknown> } }).player.findMusicFiles(id), ID_A);
  await mark("find done");
  await page.locator('footer [data-action="start"]').click();
  await onPage(page, "presenter.html");
  await mark("presenter page");
  await theRoom(app);
  await mark("room found");
  await page.evaluate(() => (window as unknown as { player: { command(c: unknown): Promise<unknown> } }).player.command({ type: "start" }));
  await mark("start command answered");
  const room = await theRoom(app);
  let seenSrc = false;
  let seenPlaying = false;
  for (let i = 0; i < 150; i++) {
    const a = await room.evaluate(() => ["local-a", "local-b"].map((id) => { const e = document.querySelector<HTMLAudioElement>(`#${id}`)!; return { src: e.getAttribute("src"), t: e.currentTime, p: e.paused }; }));
    if (!seenSrc && a.some((x) => x.src !== null)) { seenSrc = true; await mark(`audio src set ${JSON.stringify(a)}`); }
    if (!seenPlaying && a.some((x) => x.src !== null && !x.p && x.t > 0)) { seenPlaying = true; await mark(`audio playing ${JSON.stringify(a)}`); }
    await sleep(100);
  }
  const tr = await app.evaluate(() => (globalThis as unknown as { __tr: string[] }).__tr);
  const t0 = Number((tr.find((l) => l.includes("TEST find done")) ?? "0").split(" ")[0]);
  console.log("TRACE\n" + tr.map((l) => `+${Number(l.split(" ")[0]) - t0} ${l.slice(l.indexOf(" ") + 1)}`).join("\n"));
});
