// Where a test or a tool may start a browser or the app (issue #1345; pure: it reads the text it is given).
// Only the files named below may, and only in the one form that is guarded. A new place is added here, in
// review, with its guard. The rule is what may be loaded, not how a start is spelled: without the package
// there is nothing to call, whatever it is renamed to.
//
//   - A browser driver package is named only in `import type` and `export type`, and in the one import of a
//     place below, under its own name. So `launch`, `launchPersistentContext`, `launchServer`, `connect`,
//     Electron and every other browser of the package can be reached from nowhere else.
//   - In a place, that name is used only as the guarded start: no second start, no renaming, no export.
//   - The desktop shell's own package is loaded as a value by the product and by those places alone: a test
//     that had it could start the app by the program's path.
//   - A browser's program, and a browser's own way to another (`browserType()`), appear in a place alone.
//
// Limits: a package name or a program's path put together at run time is not seen, and neither is a command
// in a shell script or a package.json. docs/ (the Designer's mock-up tools) is not tests and is not read.
import { jsSource } from "../player/app/test/unit/ts-lex.ts";
import { quoted } from "./source-paths.mjs";

/** The guarded form of each kind of start. */
const CHROME = { binding: "chromium", start: /offlineBrowser\(\s*\(args\)\s*=>\s*chromium\.launch\(\{[^{}]*?\.\.\.args\]/g };
const APP = { binding: "_electron", start: /\b_electron\.launch\(\{[^{}]*?["']-r["'],\s*MAIN_GUARD\b/g };

/** The only files that may start a browser or the app. */
export const PLACES = {
  "web/test/lib/browser.ts": CHROME,
  "player/app/test/shots/page.ts": CHROME,
  "player/mobile/test/shots/phone-page.ts": CHROME,
  "player/scene/render/tools/chrome.ts": CHROME,
  "player/app/test/e2e/launch.ts": APP,
  "player/scene/spike/tools/launch.js": APP,
};

/** Copies the shell's program to change its switches, and starts nothing: it may not start a process at all. */
const COPIES_SHELL = "player/app/test/unit/app-archive.test.ts";

/** The product's own code, which runs inside the shell and loads its package. */
const PRODUCT = /^(player\/app\/src\/|player\/app\/packaging\/probe\.cjs$|player\/scene\/spike\/harness\/)/;

export const READ = /^(?!docs\/).*\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const DRIVER = /(["'`])(?:(?:[^"'`\n]*\/)?node_modules\/)?((?:@playwright\/|@wdio\/|playwright|puppeteer|selenium|webdriver|chrome-launcher|chrome-remote-interface|cypress|testcafe|nightwatch)[\w@./-]*)\1/g;
// A preload's `require("electron").ipcRenderer` runs inside the shell and can start nothing.
const SHELL = /(["'`])(?:(?:[^"'`\n]*\/)?node_modules\/)?electron(?:\/[\w./-]*)?\1(?!\)\.(?:ipcRenderer|contextBridge)\b)/g;
const PROGRAM = /(["'`])[^"'`\n]*(?:google-chrome|chromium-browser|Google Chrome\.app|[\/\\](?:chrome|chromium|msedge|firefox)(?:\.exe)?(?=["'`]))[^"'`\n]*\1|\benv(?:\.|\[["'])CHROME_PATH\b|\.browser(?:Type)\b/g;
const STARTS_PROCESSES = /["'](?:node:)?child_process["']/g;
const TYPE_ONLY = /\b(?:import|export)\s+type\b(?!\s+from\b)[\w\s{},*$]*\bfrom\s*$/;

/** The matches that are code: not text inside a string (a lint test's source, for one). */
const inCode = (text, pattern) => [...text.matchAll(pattern)].filter((m) => !quoted(text, m.index, m.index + m[0].length));

/** What is wrong with one file, as sentences; none when nothing is. */
export function browserStarts(file, source) {
  const text = jsSource(source);
  const place = PLACES[file];
  const wrong = [];
  const line = (at) => `${file}:${text.slice(0, at).split("\n").length}`;
  let allowedImports = 0;
  for (const m of inCode(text, DRIVER)) {
    const head = text.slice(0, m.index);
    if (TYPE_ONLY.test(head)) continue;
    const own = place && new RegExp(`(?:\\bimport|\\bconst)\\s*\\{\\s*${place.binding}\\s*\\}\\s*(?:from\\s*|=\\s*require\\s*\\(\\s*)$`).test(head);
    if (own && /^playwright-core$/.test(m[2]) && ++allowedImports === 1) continue;
    wrong.push(`${line(m.index)}: loads "${m[2]}": start the browser through one of the guarded helpers (scripts/browser-starts.mjs)`);
  }
  if (file === COPIES_SHELL && inCode(text, STARTS_PROCESSES).length > 0) wrong.push(`${file}: it copies the shell's program, so it may start no process`);
  if (!place && file !== COPIES_SHELL && !PRODUCT.test(file)) {
    for (const m of inCode(text, SHELL)) {
      const head = text.slice(0, m.index);
      if (!TYPE_ONLY.test(head) && /(?:\b(?:import|export)\b[\w\s{},*$]*\bfrom|\bimport|\()\s*$/.test(head)) wrong.push(`${line(m.index)}: loads electron: only the guarded helpers start the app`);
    }
  }
  if (!place) {
    for (const m of inCode(text, PROGRAM)) wrong.push(`${line(m.index)}: names a browser's program (${m[0]}): only the guarded helpers start one`);
    return wrong;
  }
  // In a place: the name is imported once and every other use of it is a guarded start.
  const uses = inCode(text, new RegExp(`(?<![\\w$.])${place.binding}(?![\\w$])`, "g")).length;
  const guarded = inCode(text, place.start).length;
  if (allowedImports !== 1 || guarded === 0 || uses !== guarded + 1) wrong.push(`${file}: every use of ${place.binding} must be its guarded start (${uses} uses, ${guarded} guarded)`);
  return wrong;
}
