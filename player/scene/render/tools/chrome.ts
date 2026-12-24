// The scene tools' only way to start Chrome. It knows only the machine itself (the desktop app's
// offline-browser.ts, as every test browser here): a name that leaves it is refused before anything is
// sent, and closing the page or the browser fails with it. Chrome comes from the machine (CHROME_PATH
// overrides); WebGL is software (SwiftShader).
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { offlineBrowser } from "../../../app/test/offline-browser.ts";

const CANDIDATES = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
const FLAGS = ["--no-sandbox", "--force-color-profile=srgb", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export function launchChrome(): Promise<Browser> {
  const found = process.env.CHROME_PATH || CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error("No Chrome found: install Google Chrome or set CHROME_PATH");
  return offlineBrowser((args) => chromium.launch({ executablePath: found, args: [...FLAGS, ...args] }));
}
