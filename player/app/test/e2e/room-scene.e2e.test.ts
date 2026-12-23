// The real 3D scene in the room window (#824): every other room e2e uses a class without songs, which the scene never draws (the
// plain screen stays, data-scene=off). Here the class has songs, so the scene mounts (data-scene=on, a canvas drawn), and a frame
// rate forced low steps the quality down to the plain screen with the class clock running on. Built app, fake backend on loopback.
// The slow rate is forced from the test: the room page's requestAnimationFrame is wrapped from outside (the scene asks for it at
// each frame), so the app has no test-only switch for it.
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { classWithSongs } from "../unit/scene-fixtures.ts";
import { ID_A } from "../unit/sync-fixtures.ts";
import { closeApp, launch } from "./launch.ts";
import { startBackend } from "./room-backend.ts";
import { onPage, theRoom, waitFor, within } from "./room-helpers.ts";

// A `scene: true` launch (launch.ts) gives Chromium software GL (SwiftShader), which the Linux and Windows runners render with; every
// other launch has no GPU and no WebGL. A macOS runner's Chromium has no
// software WebGL at all (probed on the runner: every SwiftShader and GL switch left webgl disabled), but its virtual Metal device renders it.
const GL = process.platform === "darwin" ? ["--use-angle=metal"] : [];
const T = { timeout: 120_000 };
let server: Server;
let app: ElectronApplication;
let page: Page;
let room: Page;
/** The scene's own frame-rate log lines (room-scene-log.ts), as the room page wrote them to its console. */
const rows: { fps: number; level: string }[] = [];
const logs: string[] = [];
const SLOW_MS = 400;
/**
 * Why the scene could stay off on a slow runner: the join (player/scene/render/join/scene-join.ts) starts its stall watchdog on the real
 * clock when the scene is built, and gives up ("no frames", for the rest of the class) when the first animation frame has not come within
 * STALL_MS (1.2 s). A macOS runner can be that late (the Metal device, the window entering full screen), and then data-scene never turns
 * on. The watchdog itself is the product's and is tested with a fake clock in the scene's own tests; this test is about what the scene
 * does once it draws, so the room page's clock stands still until the first animation frame is delivered, and the first frame can never
 * be "late" by the clock the join reads, however slow the runner is. After that first frame the clock is the real one again.
 */
const clockHeldUntilFirstFrame = (): void => {
  if (!location.pathname.endsWith("/room.html")) return;
  const real = performance.now.bind(performance);
  const held = real();
  let released = false;
  performance.now = () => (released ? real() : held);
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { released = true; cb(t); });
};
/** Written by the room page in the same step that wraps requestAnimationFrame: console messages of one page arrive in order, so it splits the frame-rate rows into before and after the wrap. */
const WRAPPED = "test: requestAnimationFrame wrapped";
/** Where in `rows` the wrap marker arrived (-1 until it has). */
let wrappedAt = -1;

before(async () => {
  let origin: string;
  ({ server, origin } = await startBackend(classWithSongs()));
  ({ app, page } = await launch({ page: "list", scene: true, args: ["--test-memory-keychain", ...GL], env: { PLAYER_BACKEND_ORIGIN: origin } }));
  await app.context().addInitScript(clockHeldUntilFirstFrame);
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => undefined;
  });
}, T);
after(async () => {
  await closeApp(app);
  server?.closeAllConnections();
  server?.close();
}, T);

const command = (cmd: object): Promise<unknown> => page.evaluate((c) => (window as unknown as { player: { command(c: unknown): Promise<unknown> } }).player.command(c), cmd);
/** What the room page can say about why the scene is not on (a failure message only). */
const diagnosis = (): Promise<string> =>
  room.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2") !== null;
    return `scene=${document.documentElement.dataset.scene} hidden=${document.hidden} webgl2=${gl} canvas=${document.getElementById("scene") !== null}`;
  }).then((d) => `${d}; log=${JSON.stringify(logs)}`);
const scene = (): Promise<string | undefined> => room.evaluate(() => document.documentElement.dataset.scene);
const remaining = (): Promise<number | undefined> =>
  room.evaluate(async () => ((await (window as unknown as { room: { state(): Promise<{ view: { classRemainingMs: number } | null } | null> } }).room.state())?.view?.classRemainingMs));

test("a class with songs: the scene mounts in the room window and draws its canvas", T, async () => {
  await page.waitForSelector('#app[data-body="not-paired"]');
  await page.locator('[data-action="pair"]').first().click();
  await page.waitForSelector(`#list [data-id="${ID_A}"]`, { timeout: 30_000 });
  await page.locator('footer [data-action="start"]').click();
  await onPage(page, "presenter.html");
  room = await theRoom(app);
  room.on("console", (m) => {
    const r = /^scene frame rate: second=\d+ fps=(\d+(?:\.\d+)?) level=(\w+)$/.exec(m.text());
    logs.push(m.text().slice(0, 160));
    if (m.text() === WRAPPED) wrappedAt = rows.length;
    if (r) rows.push({ fps: Number(r[1]), level: r[2]! });
  });
  // Nothing is forced here: the scene must be on before any step-down (which software GL may begin by itself some seconds later).
  await waitFor(async () => (await scene()) === "on", 60_000, "data-scene=on").catch(async (e: unknown) => {
    const gpu = await app.evaluate(({ app: a }) => JSON.stringify(a.getGPUFeatureStatus()));
    throw new Error(`${String(e)}; ${await diagnosis()}; gpu=${gpu}`, { cause: e });
  });
  // A canvas that was drawn on: the WebGL context exists and has a size, and it is the one the page shows.
  const canvas = await room.evaluate(() => {
    const c = document.getElementById("scene") as HTMLCanvasElement | null;
    return c === null ? null : { w: c.width, h: c.height, shown: getComputedStyle(document.getElementById("scene-join")!).display };
  });
  assert.ok(canvas && canvas.w > 0 && canvas.h > 0, "the scene canvas has a size");
  assert.equal(canvas.shown, "block");
});

test("a forced slow frame rate ends on the plain screen, and the class clock goes on", T, async () => {
  await command({ type: "start" });
  await waitFor(async () => (await remaining()) !== undefined, 10_000, "the running class");
  const before = (await within(10_000, "read the clock", remaining()))!;
  // About 2.5 frames a second, from the next frame on.
  await room.evaluate(([ms, marker]) => {
    const w = window as unknown as { requestAnimationFrame(cb: FrameRequestCallback): number };
    const g = window as unknown as { slowFrames: number };
    g.slowFrames = 0;
    w.requestAnimationFrame = (cb) => window.setTimeout(() => { g.slowFrames++; cb(performance.now()); }, ms);
    console.log(marker);
  }, [SLOW_MS, WRAPPED] as const);
  await waitFor(async () => (await scene()) === "off", 90_000, "the plain screen after the step-downs");
  // Why it gave way: the join's own reason, as the room page logged it. Only "too slow" is the step-down through High, Medium and Low; a
  // renderer error (a throw in a frame or in setQuality) or a stall also ends on the plain screen and would pass every other check here.
  // (The console message of the page can reach the test a moment after the page's own state, so it is waited for.)
  await waitFor(async () => logs.some((l) => l.startsWith("scene off: ")), 10_000, "the scene's reason in the room page's log");
  const off = logs.filter((l) => l.startsWith("scene off: "));
  assert.deepEqual(off, ["scene off: too slow"], `the scene gave way for being too slow: ${JSON.stringify(logs.slice(-12))}`);
  // What the scene itself measured after the wrap: never faster than the forced rate allows. The first row after the marker is the
  // window that was open when the wrap came, with frames from before it, so it is left out. (Counting rows from the number logged when
  // the wrap was made is not enough: a row still on its way to the test then lands before the marker and shifts the count.)
  assert.ok(wrappedAt >= 0, "the wrap marker reached the test");
  const seen = rows.slice(wrappedAt + 1);
  assert.ok(seen.length >= 1, "the scene logged samples while it was slowed");
  assert.ok(seen.every((r) => r.fps <= 3), `the forced rate decided the frame rate: ${JSON.stringify(seen)}`);
  // The scene took its frames through the wrap (not through the real frame clock), at the forced pace: at most one per SLOW_MS.
  const wrapped = await room.evaluate(() => (window as unknown as { slowFrames: number }).slowFrames);
  assert.ok(wrapped >= 3, `the scene's frames came through the wrapped requestAnimationFrame (${wrapped})`);
  const after = (await within(10_000, "read the clock", remaining()))!;
  assert.ok(after < before, `the class clock continued (${before} to ${after})`);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await scene(), "off", "it stays on the plain screen");
  assert.ok((await remaining())! < after, "and the clock still goes on");
  assert.equal(await room.locator(".gel").count() > 0, true, "the plain screen is the one drawn");
});
