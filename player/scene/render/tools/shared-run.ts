// Runs the shared-1 gates (tools/shared-shots.ts) on their own, for working on one: `npm run shared -- sway decay` (arguments pick the gates;
// none runs all). `npm test` runs them with the rest of the shots. Chrome is started by chrome.ts.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { launchChrome } from "./chrome.ts";
import { install } from "./guard-trap.ts";
import { reportShared } from "./shared-shots.ts";
import { RENDER_DIR } from "./tokens-file.ts";

const PAGE = pathToFileURL(join(RENDER_DIR, "dist", "index.html")).href;
const browser = await launchChrome();
const open = async (w: number, h: number, query: string) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) problems.push(`left the file system: ${r.url()}`); });
  await install(page);
  await page.goto(`${PAGE}?manual=1${query}`);
  await page.waitForFunction(() => "__scene" in window);
  return { page, problems };
};
const only = process.argv.slice(2);
try {
  await reportShared(open, join(RENDER_DIR, "artifacts"), only.length > 0 ? only : undefined);
} finally {
  await browser.close();
}
