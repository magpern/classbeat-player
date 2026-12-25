// The phone app's pages as shipped (build-config.mjs, src/page.ts with its CSP), built into a temporary
// folder and opened from files in headless Chrome, with a stand-in for Capacitor's native bridge that
// answers the pages' calls from fixed values and records them (issue #871). No device, no
// network, no account. Playwright drives the Chrome the machine already has; CHROME_PATH overrides it.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Plugin } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { buildOptions } from "../../build-config.mjs";
import { PAGES, pageHtml, type PageName } from "../../src/page.ts";
import { offlineBrowser } from "../../../app/test/offline-browser.ts";

export const MOBILE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The space a page has on an iPhone with a notch, inside the status bar, the notch and the home indicator, each way up (issue #1287). */
export const INSIDE_INSETS = [[393, 759], [734, 372]] as const;
/** Kept by CI as `app-screenshots` (#875). */
export const SHOT_DIR = join(MOBILE, "screenshots");
const CANDIDATES = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];

/** Headless Chrome that knows only the machine itself (the desktop app's offline-browser.ts): a name that leaves it fails the test. */
export function launchChrome(): Promise<Browser> {
  const found = process.env.CHROME_PATH || CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error("No Chrome found: install Google Chrome or set CHROME_PATH");
  return offlineBrowser((args) => chromium.launch({ executablePath: found, args: ["--no-sandbox", "--force-color-profile=srgb", ...args] }));
}

/** Builds the pages as build.mjs does, into a new temporary folder; returns it and how to remove it. `plugins`: a stand-in for a module (rider-sensors.test.ts). */
export async function buildSite(swift?: string, plugins: Plugin[] = []): Promise<{ dir: string; remove: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "classbeat-mobile-shots-"));
  await build({ ...buildOptions(dir, swift), absWorkingDir: MOBILE, logLevel: "silent", plugins });
  for (const name of Object.keys(PAGES) as PageName[]) writeFileSync(join(dir, name), pageHtml(name));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** What native code answers, by method; a method not named here never settles (as a refused call would not matter). */
export type Answers = Readonly<Record<string, unknown>>;

// The parts of Capacitor's native bridge that @capacitor/core reads (PluginHeaders, nativePromise):
// each mode's plugin, with the methods its pages call.
const BRIDGE = `
  window.__native = [];
  window.Capacitor = {
    PluginHeaders: [{ name: "InstructorMode", methods: ["askRiderMode", "listClasses", "getClass", "syncNow", "unpair", "pairAgain", "followAccess", "openFollowSetting", "follow", "unfollow", "reading", "sendPlay", "sendPause", "sendNext"].map((name) => ({ name, rtype: "promise" })) },
      { name: "RiderMode", methods: ["instructorWay", "askInstructorMode", "join", "open", "receive", "leave"].map((name) => ({ name, rtype: "promise" })) }],
    nativePromise: (plugin, method, options) => {
      window.__native.push([plugin, method, options ?? null]);
      // Rider mode's live session has a stand-in of its own (rider-page.ts).
      if (window.__rider?.[method]) return window.__rider[method]();
      if (!(method in window.__answers)) return new Promise(() => {});
      // A method a test holds is answered when the test releases it, with the answer of that moment.
      const answer = () => JSON.parse(JSON.stringify(window.__answers[method]));
      if (window.__hold?.includes(method)) return new Promise((resolve) => (window.__held ??= []).push(() => resolve(answer())));
      return Promise.resolve(answer());
    },
  };
`;

export interface PhonePage {
  readonly page: Page;
  /** The native calls the pages made, in order: [plugin, method, options]. */
  native(): Promise<unknown[][]>;
  readonly errors: string[];
  /** Requests that left the built files (there must be none). */
  readonly external: string[];
  close(): Promise<void>;
}

/** Opens [path] of the built site (with its query and fragment) at [size], time paused. [setup] runs before the page's own script. [phone]: a phone's view, which alone takes a text size (text-size.ts). */
export async function openPhonePage(browser: Browser, dir: string, path: string, size: readonly [number, number], answers: Answers, platform: "web" | "ios" = "web", setup = "", phone = false): Promise<PhonePage> {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1, hasTouch: true, isMobile: phone });
  // Code serialised into the page by `evaluate` may be wrapped by the transpiler's `__name` helper.
  await context.addInitScript("globalThis.__name = (f) => f;");
  await context.addInitScript(`window.__answers = ${JSON.stringify(answers)};`);
  // Capacitor reads the platform from the web view: WKWebView's message handler is what says iOS.
  if (platform === "ios") await context.addInitScript("window.webkit = { messageHandlers: { bridge: { postMessage() {} } } };");
  await context.addInitScript(BRIDGE);
  if (setup !== "") await context.addInitScript(setup);
  const page = await context.newPage();
  await page.clock.install({ time: new Date("2026-11-26T18:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-26T18:00:01Z"));
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("request", (r) => {
    if (!r.url().startsWith("file:")) external.push(r.url());
  });
  await page.goto(`file://${join(dir, path)}`);
  return {
    page,
    errors,
    external,
    native: () => page.evaluate(() => (window as unknown as { __native: unknown[][] }).__native),
    close: () => context.close(),
  };
}

/**
 * Lets every answer already due be shown. By a message and never a timer: the page's clock is paused, so
 * `setTimeout(…, 0)` fires only if it is asked for soon enough after the load, and on a slow machine never.
 */
export const settle = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => r(null);
    c.port2.postMessage(0);
  }));

/** Saves a picture of the page as screenshots/<name>.png. */
export async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
}
