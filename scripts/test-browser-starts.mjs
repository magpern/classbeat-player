// Tests scripts/browser-starts.mjs (issue #1345), and holds every file of the repository to it. No network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PLACES, READ, browserStarts } from "./browser-starts.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const files = execFileSync("git", ["-C", repo, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter((f) => READ.test(f));
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

describe("the repository", () => {
  it("starts a browser or the app only in the guarded places", () => {
    assert.ok(files.length > 500, `only ${files.length} files read`);
    assert.deepEqual(files.flatMap((f) => browserStarts(f, read(f))), []);
  });
  it("has every place, and each starts something", () => {
    for (const place of Object.keys(PLACES)) assert.ok(files.includes(place), place);
  });
});

const fails = (source, file = "web/test/spec/new.test.ts") => assert.notDeepEqual(browserStarts(file, source), [], source);
const passes = (source, file = "web/test/spec/new.test.ts") => assert.deepEqual(browserStarts(file, source), [], source);

describe("a plain start elsewhere", () => {
  it("fails for every way of starting a browser, renamed or not", () => {
    for (const source of [
      'import { chromium } from "playwright-core";\nawait chromium.launch();',
      'import { chromium as c } from "playwright-core";\nawait c.launchPersistentContext("/tmp/x");',
      'import { chromium } from "playwright";\nawait chromium.launchServer();',
      'import * as pw from "playwright-core";\nawait pw.chromium.connect("ws://x");',
      'import pw from "playwright-core";\nawait pw.chromium.connectOverCDP("http://x");',
      'import { _electron as shell } from "playwright-core";\nawait shell.launch({});',
      'import { firefox } from "@playwright/test";',
      'import { webkit, type Page } from "playwright-core";',
      'import type from "playwright-core";',
      'const { chromium } = require("playwright");',
      'const pw = await import("playwright-core");',
      "const pw = await import(`playwright-core`);",
      'const pw = createRequire(import.meta.url)("playwright-core");',
      'const pw = await import("../../node_modules/playwright-core/index.mjs");',
      'export * from "playwright-core";',
      'export { chromium } from "playwright-core";',
      'import puppeteer from "puppeteer";',
      'import { Builder } from "selenium-webdriver";',
      'import { remote } from "webdriverio";',
      "const other = await browser.browserType().launch();",
      'spawn("/usr/bin/google-chrome", ["--headless"]);',
      "spawn(process.env.CHROME_PATH, []);",
      '/* a note */ const { chromium } = require("playwright"); // another',
    ]) fails(source);
  });
  it("fails for the app, started by its program", () => {
    for (const source of ['import electron from "electron";\nspawn(electron, ["."]);', 'const path = require("electron");', 'spawn((await import("electron")).default, []);'])
      fails(source, "player/app/test/unit/new.test.ts");
    fails('import { spawn } from "node:child_process";', "player/app/test/unit/app-archive.test.ts");
  });
  it("passes types, the product's own electron, and text about them", () => {
    passes('import type { Browser, Page } from "playwright-core";');
    passes('export type { Browser } from "playwright-core";');
    passes('import { app } from "electron";', "player/app/src/main/new.ts");
    passes('import type { App } from "electron";');
    passes(`lint('import { chromium } from "playwright-core";');`);
    passes('// import { chromium } from "playwright-core";');
    passes(String.raw`writeFileSync(probe, 'require("electron").ipcRenderer.send(1);');`);
  });
});

describe("a guarded place", () => {
  const web = "web/test/lib/browser.ts";
  const guarded = 'import { chromium } from "playwright-core";\nofflineBrowser((args) => chromium.launch({ args: ["--no-sandbox", ...args] }));';
  const app = "player/app/test/e2e/launch.ts";
  const started = 'import { _electron } from "playwright-core";\n_electron.launch({ args: ["-r", MAIN_GUARD, dir] });';
  it("passes with its guarded start", () => {
    passes(guarded, web);
    passes(started, app);
  });
  it("fails without the guard, or with anything beside it", () => {
    fails('import { chromium } from "playwright-core";\nchromium.launch({ args: [...args] });', web);
    fails(guarded.replace(", ...args]", "]"), web);
    for (const more of ["chromium.launch();", "chromium.launchPersistentContext(dir);", "const c = chromium;", "export { chromium };", 'import { firefox } from "playwright-core";', 'import { chromium as c } from "playwright-core";'])
      fails(`${guarded}\n${more}`, web);
    fails(started.replace('"-r", MAIN_GUARD, ', ""), app);
    fails(`${started}\n_electron.launch({ args: [dir] });`, app);
    fails(guarded, app);
  });
});
