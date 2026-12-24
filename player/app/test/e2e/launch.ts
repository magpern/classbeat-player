// Starts the built application under Playwright's Electron support. Needs a display (xvfb-run on
// headless Linux). The headless-only Chromium flags are passed HERE, never set by the app itself.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";
import type { ElectronApplication, Page } from "playwright-core";
import { PAGE_ADDRESS } from "../../src/core/app-address.ts";

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The network guard of the app's main process (main-netguard.ts), and where each app's refusals are written. */
const MAIN_GUARD = join(dirname(fileURLToPath(import.meta.url)), "main-netguard.ts");
const refusals = new WeakMap<ElectronApplication, string>();

export interface LaunchOptions {
  /** Extra switches for the app, before the app's folder. */
  readonly args?: readonly string[];
  /** Extra environment for the app. */
  readonly env?: Readonly<Record<string, string>>;
  /** The user-data folder; a new temporary one when not given. */
  readonly userData?: string;
  /**
   * The page the window shows when the test starts. The app starts on the class list; the older
   * tests are about the presenter, so by default the window is taken to the presenter page from the
   * main process, as the shell does it. "list" leaves it where the app put it.
   */
  readonly page?: "presenter" | "list";
  /** The folder of the built app; this repository's own when not given. */
  readonly appDir?: string;
  /**
   * Lets the room build its 3D scene (WebGL, rendered by SwiftShader). Off by default. Forcing SwiftShader made the GPU process of the
   * Windows runner burn 84 to 98 % CPU for as long as a class ran, because every frame of the full-screen room window went through it.
   * That stalled the main process for up to 2.7 s at a time and made Start, snapshots and cues arrive seconds late (#1113, #1118).
   * Without it (`--disable-gpu --disable-software-rasterizer`) the GPU process stays at 0 to 2 % and the longest stall seen is 91 ms.
   * With no WebGL the room shows its plain screen, the fallback it has for that; only the test of the scene itself asks for the scene.
   */
  readonly scene?: boolean;
}

/** Rejects with a clear message when `work` does not settle in time (a start that hangs must fail, never wait). */
function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`e2e: ${what} did not happen within ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Waits until the page's document has been parsed, by asking the page, not by Playwright's load-state bookkeeping. `waitForLoadState`
 * answers from the lifecycle events Playwright saw for the frame; the shell navigates the window itself (loadURL in the main process),
 * and on Windows CI that left it waiting the whole 30 s for an event it had already missed although the page was loaded (seen in
 * `web preferences of the live window`, which then failed every test after it). The document's own state cannot be missed. The poll is
 * on a timer, not on animation frames, which a window that is not shown does not run.
 */
export function documentParsed(page: Page, ms = 30_000): Promise<unknown> {
  return page.waitForFunction(() => document.readyState !== "loading", undefined, { polling: 100, timeout: ms });
}

/**
 * Fails when the app's main process asked for anything outside the machine. closeApp does this; a test
 * that closes the app itself calls it after.
 */
export function assertStayedLocal(app: ElectronApplication): void {
  const file = refusals.get(app);
  if (file === undefined) return;
  const refused = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (refused !== "") throw new Error(`e2e: the app asked outside the machine: ${refused.split("\n").join(", ")}`);
}

/**
 * Closes the app and makes sure its process is gone: a polite close first, the kill after a limit.
 * A process left behind keeps the test runner alive, which is what turned one failed start into a
 * hang that only a manual cancel ended.
 */
export async function closeApp(app: ElectronApplication | undefined): Promise<void> {
  if (!app) return;
  const child = app.process();
  try {
    await within(app.close(), 15_000, "the app closing");
  } catch {
    // Fall through to the kill.
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  assertStayedLocal(app);
}

/**
 * The update checker never reaches the network in a test (ADR 0014 section 6): automatic checks off,
 * and a feed override that no fetch accepts, so even Check now ends in "could not check" with no
 * request. A test that wrote its own settings file keeps it.
 */
function noUpdateChecks(userData: string): void {
  try {
    writeFileSync(join(userData, "update-settings.json"), `${JSON.stringify({ automaticChecks: false, prereleases: false, feed: "" })}\n`, { flag: "wx" });
  } catch {
    // Already there.
  }
}

export async function launch(opts: LaunchOptions = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const userData = opts.userData ?? mkdtempSync(join(tmpdir(), "player-e2e-"));
  noUpdateChecks(userData);
  // A new file for each start: a user-data folder can be used again.
  const refused = join(mkdtempSync(join(tmpdir(), "player-e2e-net-")), "refused.txt");
  let app: ElectronApplication | undefined;
  try {
    app = await within(
      _electron.launch({
        executablePath: electronPath as unknown as string,
        // CI runs as a user without the Chromium sandbox helper; software GL (SwiftShader) only for a test that asks for the scene.
        args: ["-r", MAIN_GUARD, "--no-sandbox", ...(opts.scene ? ["--use-gl=angle", "--use-angle=swiftshader"] : ["--disable-gpu", "--disable-software-rasterizer"]), `--user-data-dir=${userData}`, ...(opts.args ?? []), opts.appDir ?? APP_DIR],
        cwd: opts.appDir ?? APP_DIR,
        env: { ...process.env, ...opts.env, CLASSBEAT_TEST_REFUSED: refused } as Record<string, string>,
      }),
      60_000,
      "the app starting",
    );
    refusals.set(app, refused);
    // A live window: it exists and its page has loaded before any test looks at it.
    const page = await within(app.firstWindow(), 60_000, "the first window opening");
    await within(documentParsed(page), 35_000, "the first window loading");
    if (page.isClosed()) throw new Error("e2e: the first window closed before the test started");
    // The app's own first load (the class list, started by the shell with loadURL) must be over:
    // Playwright's firstWindow and "domcontentloaded" can be answered by the window's blank first
    // page, and a load started now would abort the shell's, which Electron reports as the
    // rejection (-3, ERR_ABORTED) of the NEW load. Seen on Windows CI (#571).
    await within(
      app.evaluate(async ({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0]!.webContents;
        while (wc.isLoading() || !wc.getURL().endsWith("//list/classlist.html")) {
          await new Promise<void>((resolve) => {
            wc.once("did-stop-loading", () => resolve());
            setTimeout(() => resolve(), 200);
          });
        }
      }),
      30_000,
      "the class list's first load finishing",
    );
    if ((opts.page ?? "presenter") === "presenter") {
      await within(
        app.evaluate(async ({ BrowserWindow }, url) => {
          await BrowserWindow.getAllWindows()[0]!.loadURL(url);
        }, PAGE_ADDRESS.presenter),
        30_000,
        "the presenter page loading",
      );
      await within(page.waitForFunction(() => location.pathname.endsWith("/presenter.html")), 30_000, "the presenter page showing");
      await documentParsed(page);
    }
    return { app, page };
  } catch (error) {
    // Never leave a half-started app behind: it would keep the process alive after the failure.
    await closeApp(app);
    throw new Error(`e2e: the app did not start with a live window: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
