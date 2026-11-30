// Issue #1089: `namesShell` (macos-checks.ts) catches electron's `shell` reached through a dynamic
// import of electron or through a module that re-exports `shell`. Each planted file below is caught
// by exactly the part it names and missed by the others, so removing that part fails its case.
import assert from "node:assert/strict";
import { test } from "node:test";
import { anyOf, holders, namesShell, OPENS_PAGE, OPENS_RELEASE, SHELL_REACH } from "./macos-checks.ts";

type Part = keyof typeof SHELL_REACH;
const PARTS = Object.keys(SHELL_REACH) as Part[];
const PATH = "main/planted.ts";

// Caught by one part alone: each shows that part is needed.
const ONLY: readonly [part: Part, form: string, text: string][] = [
  ["loaders", "a dynamic import of electron, the name built at run time", 'const e = await import("electron");\nconst k = ["sh", "ell"].join("");\nvoid e[k];'],
  ["loaders", "a dynamic import of a computed specifier", 'const m = ["elec", "tron"].join("");\nconst e = await import(m);\nvoid e;'],
  ["loaders", "a module that re-exports all of electron", 'export * from "electron";'],
  ["loaders", "a module that re-exports all of an electron subpath", "export * from 'electron/common';"],
  ["loaders", "createRequire", 'import { createRequire } from "node:module";\nconst load = createRequire(import.meta.url);\nvoid load;'],
  // The allowed import form is the whole line (ELECTRON_IMPORT): text after it on the same line is not allowed.
  ["loaders", "an allowed import and a dynamic import of electron on one line", 'import { app } from "electron"; await import("electron");'],
  ["loaders", "an allowed import and an all-of-electron re-export on one line", 'import { app } from "electron"; export * from "electron/common";'],
  ["loaders", "an allowed import and a computed dynamic import on one line", 'import { app } from "electron"; await import(["elec", "tron"].join(""));'],
  ["names", "a module that re-exports shell from another", 'export { shell } from "./pairing/setup.ts";'],
  ["names", "a module that re-exports shell under another name", 'export { shell as open } from "./pairing/setup.ts";'],
  ["names", "a module that imports shell from a re-exporting module", 'import { shell } from "./open.ts";\nvoid shell.openExternal(u);'],
  ["names", "shell named as a key", 'import * as m from "./open.ts";\nvoid m["shell"];'],
];
// Caught by more than one part (`imports`, the check before #1089, is kept whole; the others now cover it).
const ANY: readonly [form: string, text: string][] = [
  ["a default import of electron", 'import e from "electron";\nvoid e;'],
  ["a namespace import of electron", 'import * as e from "electron";\nvoid e;'],
  ["a dynamic import of electron, shell destructured", 'const { shell } = await import("electron");\nvoid shell.openExternal(u);'],
  ["a dynamic import of electron, shell renamed", 'const { shell: s } = await import("electron");\nvoid s.openExternal(u);'],
  ["a dynamic import of electron, .shell", 'void (await import("electron")).shell.openExternal(u);'],
  ["a module that re-exports electron's shell", 'export { shell } from "electron";'],
  ["electron/common", 'import { shell } from "electron/common";'],
  ["an aliased static import", 'import { shell as s } from "electron";'],
  ["require", 'const { shell } = require("electron");'],
];

test("namesShell catches shell reached through a dynamic import or a re-export, each part needed (#1089)", () => {
  for (const [part, form, text] of ONLY) {
    assert.ok(SHELL_REACH[part](PATH, text), `${part} catches ${form}`);
    assert.ok(namesShell(PATH, text), `namesShell catches ${form}`);
    const others = PARTS.filter((p) => p !== part).map((p) => SHELL_REACH[p]);
    assert.ok(!anyOf(others)(PATH, text), `${form} is caught by ${part} alone`);
  }
  for (const [form, text] of ANY) assert.ok(namesShell(PATH, text), `namesShell catches ${form}`);
});

test("the plain static imports of electron that name no shell reach nothing", () => {
  for (const text of ['import { app, BrowserWindow, ipcMain } from "electron";', 'import type { WebContents } from "electron";', "run({ shell: false });"]) {
    assert.ok(!namesShell(PATH, text), text);
  }
});

test("each part hits no source but the two setups", () => {
  for (const part of PARTS) {
    for (const path of holders(SHELL_REACH[part])) assert.ok([OPENS_PAGE, OPENS_RELEASE].includes(path), `${part}: ${path}`);
  }
  assert.deepEqual(holders(namesShell), [OPENS_PAGE, OPENS_RELEASE].sort());
});
