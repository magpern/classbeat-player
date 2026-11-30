// Local music playback on the built app (issue #1025; ADR 0017 section 3): a paired class whose
// two songs are the instructor's own files. The files are a generated tone (toneWav, nothing
// downloaded) in a temporary folder, found through the stubbed folder dialog. Start plays the
// first file in the room's <audio> from `cbp-local:`, in step with the class clock (the test Pauses right
// after Start and Resumes once the file is cued, so a slow check at Start cannot move it into song 2); Pause pauses
// it and Resume carries on; the second song follows; and at the class end nothing plays. Fake
// backend on loopback, no network, no real account, no real audio.
import assert from "node:assert/strict";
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
import { onPage, theRoom, waitFor, within } from "./room-helpers.ts";

const T = { timeout: 120_000 };
const SONG_MS = 8_000;
/** How far the class clock may sit from the audio's position at the same instant. */
const IN_STEP_S = 1.5;
/**
 * Each file is 800 ms longer than its song's window (inside the 1 s the length check allows), so the
 * second one would play on past the class end if the player did not stop it there.
 */
const FILE_MS = SONG_MS + 800;
/** Two different files (the second has a tail), so each song has its own hash. */
const FILES = [Buffer.from(toneWav(FILE_MS)), Buffer.concat([Buffer.from(toneWav(FILE_MS)), Buffer.from("second")])];

/** A 16 s class with two local songs, read as any class from the class list is. */
function localClass(): Record<string, unknown> {
  const doc = baseDocument("Local music e2e");
  doc.format_version = "1.4";
  (doc.class as Record<string, unknown>).length_ms = 2 * SONG_MS;
  doc.music = { source: "local", design_crossfade_ms: 2_000, song_timing: "estimated" };
  doc.totals = { length_ms: 2 * SONG_MS, time_in_zone_ms: { "1": SONG_MS, "2": 0, "3": SONG_MS, "4": 0, "5": 0 } };
  doc.intervals = [
    { start_ms: 0, length_ms: SONG_MS, zone: 1, cadence: { from: 80, to: 90 }, position: "seated", cue: "Easy" },
    { start_ms: SONG_MS, length_ms: SONG_MS, zone: 3, cadence: { from: 90, to: 100 }, position: "seated", cue: "Steady" },
  ];
  doc.songs = FILES.map((b, k) => ({
    title: `Song ${k + 1}`,
    artist: "Tone",
    length_ms: FILE_MS,
    start_ms: k * SONG_MS,
    end_ms: (k + 1) * SONG_MS,
    ids: { local_file: { sha256: createHash("sha256").update(b).digest("hex"), size_bytes: b.length, file_name: `tone-${k + 1}.wav` } },
  }));
  return doc;
}

const musicDir = mkdtempSync(join(tmpdir(), "player-e2e-local-music-"));
let server: Server;
let app: ElectronApplication;
let page: Page;
let room: Page;
/** The play URL of the first song, noted by the first test: the second song's must be another one. */
let firstSrc = "";

before(async () => {
  mkdirSync(join(musicDir, "sub"));
  FILES.forEach((b, k) => writeFileSync(join(musicDir, "sub", `any-name-${k}.wav`), b));
  let origin: string;
  ({ server, origin } = await startBackend(localClass()));
  ({ app, page } = await launch({ page: "list", args: ["--test-memory-keychain"], env: { PLAYER_BACKEND_ORIGIN: origin } }));
  await app.evaluate(({ shell, dialog }, folder) => {
    shell.openExternal = async () => undefined;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
  }, musicDir);
}, T);
after(async () => {
  await closeApp(app);
  server?.closeAllConnections();
  server?.close();
}, T);

const command = (type: string): Promise<unknown> =>
  within(10_000, `the ${type} command`, page.evaluate((t) => (window as unknown as { player: { command(c: unknown): Promise<unknown> } }).player.command({ type: t }), type));
const clockView = (): Promise<{ status: string; classMs: number }> =>
  page.evaluate(async () => ((await (window as unknown as { player: { getState(): Promise<{ view: { status: string; classMs: number } }> } }).player.getState()).view));
const audio = (): Promise<{ src: string | null; time: number; paused: boolean }[]> =>
  room.evaluate(() => ["local-a", "local-b"].map((id) => {
    const a = document.querySelector<HTMLAudioElement>(`#${id}`)!;
    return { src: a.getAttribute("src"), time: a.currentTime, paused: a.paused };
  }));
const playing = async (): Promise<{ src: string | null; time: number }[]> => (await audio()).filter((a) => a.src !== null && !a.paused);

test("Start, held at the class start until the first file is cued, then Resume: the file plays from cbp-local in step with the class clock", T, async () => {
  await page.waitForSelector('#app[data-body="not-paired"]');
  await page.locator('[data-action="pair"]').first().click();
  await page.waitForSelector(`#list [data-id="${ID_A}"]`, { timeout: 30_000 });
  // Find music files: the stubbed dialog answers the folder; the answer holds a status and `found`/`missing` only.
  const found = await page.evaluate((id) => (window as unknown as { player: { findMusicFiles(i: string): Promise<unknown> } }).player.findMusicFiles(id), ID_A);
  assert.deepEqual(found, { status: "done", songs: ["found", "found"], limit_reached: false });

  await page.locator('footer [data-action="start"]').click();
  await onPage(page, "presenter.html");
  room = await theRoom(app);
  await room.waitForSelector("#local-a", { state: "attached" });
  // The page notes the furthest position each <audio> reaches, every 50 ms.
  await room.evaluate(() => {
    const w = window as unknown as { __max: number[] };
    w.__max = [0, 0];
    setInterval(() => ["local-a", "local-b"].forEach((id, i) => (w.__max[i] = Math.max(w.__max[i]!, document.querySelector<HTMLAudioElement>(`#${id}`)!.currentTime))), 50);
  });
  // The page records the moment a source is removed (the silence cue), so a poll cannot miss it when the next
  // file's cue follows a few ms later. The flag is set only when that removal leaves both room sources empty,
  // and it is cleared just before Start, so nothing that happens before Start (a probe cue, an empty slot 1)
  // can set it.
  await room.evaluate(() => {
    const w = window as unknown as { __emptied: boolean };
    const els = ["local-a", "local-b"].map((id) => document.querySelector<HTMLAudioElement>(`#${id}`)!);
    w.__emptied = false;
    // An empty slot is cued by removeAttribute("src") (renderer/room-local.ts); note it at the call itself.
    for (const el of els) {
      const remove = el.removeAttribute.bind(el);
      el.removeAttribute = (name: string): void => {
        remove(name);
        if (name === "src" && els.every((x) => x.getAttribute("src") === null)) w.__emptied = true;
      };
    }
  });
  // Start runs the class clock at once, but the local music joins only when the check at Start has finished, at
  // the class time the clock has reached by then. On a slow runner (Windows) that took about 8 s, so the first
  // sound came in song 2 (or near the class end). The test therefore Pauses right after Start, which holds the
  // class at its start, waits for the first file to be cued, and Resumes. Where the class is no longer depends
  // on runner speed; the product's late join (unit-tested in local-player.test.ts) stays as designed.
  const startedAt = Date.now();
  // Start sends a silence cue only if the last cue was not already empty (local-player.ts silence()), so when the
  // probes have finished the sources are empty and no removal will follow: count them as emptied right now.
  await room.evaluate(() => {
    const w = window as unknown as { __emptied: boolean };
    w.__emptied = ["local-a", "local-b"].every((id) => document.querySelector<HTMLAudioElement>(`#${id}`)!.getAttribute("src") === null);
  });
  await command("start");
  await command("pause");
  // Start empties the probe's <audio> (the shell silences them), and that cue reaches the room a moment after
  // the Pause answers; a source seen before then is the probe's. Once the room's sources are empty, a source that
  // stays through two looks 300 ms apart is the one cued after the check.
  await waitFor(() => room.evaluate(() => (window as unknown as { __emptied: boolean }).__emptied), 30_000, "the silence cue to empty the room's sources");
  await waitFor(async () => {
    const first = (await audio()).map((x) => x.src);
    if (first.every((u) => u === null)) return false;
    await sleep(300);
    return (await audio()).some((x, i) => x.src !== null && x.src === first[i]);
  }, 60_000, "the first file cued at the class start");
  assert.equal((await clockView()).status, "paused");
  assert.ok((await clockView()).classMs < SONG_MS / 2, "the class was held in song 1 until the music was ready");
  await command("resume");

  await waitFor(async () => (await playing()).length === 1 && (await playing())[0]!.time > 0.5, 30_000, "the first song playing in the room");
  const [a] = await playing();
  assert.match(a!.src!, /^cbp-local:\/\/play\/[0-9a-f]{32}$/);
  assert.ok(!/any-name|tone-|sub/.test(a!.src!), "no file name or path in the play URL");
  firstSrc = a!.src!;
  // In step: the class clock and the file's own position agree (song 1 starts at class time 0). The two are read
  // through different channels (the clock over IPC from the main process, the audio in the room page), so the
  // audio is read before and after the clock: the clock was taken between those two instants, so it must lie
  // within the audio's span over them (plus the tolerance). A stall on a slow runner between the reads then only
  // widens the span; it can no longer look like drift. A clock really apart from the audio still falls outside.
  const readAt = [Date.now()];
  const [atStart] = await playing();
  readAt.push(Date.now());
  const v = await clockView();
  readAt.push(Date.now());
  const [atEnd] = await playing();
  readAt.push(Date.now());
  assert.equal(v.status, "running");
  const clockS = v.classMs / 1000;
  assert.ok(
    clockS >= atStart!.time - IN_STEP_S && clockS <= atEnd!.time + IN_STEP_S,
    `class ${v.classMs} ms, audio ${atStart!.time} s to ${atEnd!.time} s; ms since Start at the reads: ${readAt.map((t) => t - startedAt).join(", ")}`,
  );
});

test("Pause pauses the audio and the class clock together; Resume plays on", T, async () => {
  await command("pause");
  await waitFor(async () => (await playing()).length === 0, 3_000, "the audio to pause");
  const held = await clockView();
  assert.equal(held.status, "paused");
  const times = (await audio()).map((x) => x.time);
  await sleep(1500);
  assert.deepEqual((await audio()).map((x) => x.time), times, "the audio's position moved while paused");
  assert.equal((await clockView()).classMs, held.classMs, "the clock moved while paused");

  await command("resume");
  await waitFor(async () => (await playing()).length >= 1, 15_000, "the audio to play again");
  await waitFor(async () => (await clockView()).classMs > held.classMs + 500, 10_000, "the clock to run again");
});

test("the second song follows, and at the class end nothing plays", T, async () => {
  assert.match(firstSrc, /^cbp-local:\/\/play\//, "the first test noted song 1's play URL");
  // Song 2's own URL is the one playing: not song 1 still sounding, and not any other non-null source.
  await waitFor(async () => (await playing()).some((p) => /^cbp-local:\/\/play\/[0-9a-f]{32}$/.test(p.src ?? "") && p.src !== firstSrc) && (await clockView()).classMs > SONG_MS + 500, 40_000, "the second song");
  await waitFor(async () => (await clockView()).classMs >= 2 * SONG_MS, 40_000, "the class end");
  await waitFor(async () => (await playing()).length === 0, 10_000, "the audio to stop");
  // It stays stopped: the clock ended and holds at the class end, and nothing starts again.
  const ended = await clockView();
  assert.equal(ended.status, "ended");
  assert.equal(ended.classMs, 2 * SONG_MS, "the class time is the class end");
  await sleep(2000);
  assert.deepEqual(await clockView(), ended, "the clock stays ended at the class end");
  assert.deepEqual(await playing(), []);
  assert.ok((await audio()).every((x) => x.paused));
  // The second file runs 800 ms past the class end; it was stopped at the end, not at its own end.
  const [, furthest] = await room.evaluate(() => (window as unknown as { __max: number[] }).__max);
  assert.ok(furthest! > SONG_MS / 1000 - 0.5, "the second song played");
  assert.ok(furthest! <= SONG_MS / 1000 + 0.35, `the second song reached ${furthest} s of its ${SONG_MS / 1000} s window`);
});
