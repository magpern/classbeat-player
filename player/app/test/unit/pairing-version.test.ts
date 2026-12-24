// The version a computer sends when it pairs (ADR 0014, amendment of 2026-12-24; #1310): a package's own, and
// the word for a development build from an unpackaged run, as Settings shows it. Through the shell's own setup,
// with a stand-in for Electron and for `fetch`. No network.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEVELOPMENT, runningVersion } from "../../src/core/update/running.ts";
import { REPO } from "./fixtures.ts";
import { fakeSafe } from "./mix-fakes.ts";
import { ORIGIN } from "./pairing-tokens.ts";

const data = mkdtempSync(join(tmpdir(), "cbp-version-"));
const app = { getPath: () => data, getVersion: () => "0.0.0", isPackaged: false, commandLine: { hasSwitch: () => false } };
(globalThis as unknown as { __electron: unknown }).__electron = { app, safeStorage: fakeSafe(), shell: { openExternal: async () => undefined } };
registerHooks({
  resolve: (name, context, next) =>
    name === "electron" ? { url: "data:text/javascript,export const { app, safeStorage, shell } = globalThis.__electron;", format: "module", shortCircuit: true } : next(name, context),
});
const { ORIGIN_SETTING, setupPairing } = await import("../../src/main/pairing/setup.ts");

/** What the backend is sent as the version when this app pairs. */
async function sent(): Promise<unknown> {
  const real = globalThis.fetch;
  const before = process.env[ORIGIN_SETTING];
  process.env[ORIGIN_SETTING] = ORIGIN;
  let pairing: ReturnType<typeof setupPairing> | null = null;
  try {
    return await new Promise((resolve) => {
      globalThis.fetch = (async (_url: URL, init: RequestInit) => {
        resolve((JSON.parse(String(init.body)) as { version: unknown }).version);
        return new Response("{}", { status: 503 });
      }) as unknown as typeof fetch;
      pairing = setupPairing();
      pairing.start();
    });
  } finally {
    (pairing as ReturnType<typeof setupPairing> | null)?.stop();
    globalThis.fetch = real;
    if (before === undefined) delete process.env[ORIGIN_SETTING];
    else process.env[ORIGIN_SETTING] = before;
  }
}

test("an unpackaged run pairs as a development build, and a package under its own version", async () => {
  try {
    assert.equal(await sent(), DEVELOPMENT);
    Object.assign(app, { isPackaged: true, getVersion: () => "1.2.3-rc.1" });
    assert.equal(await sent(), "1.2.3-rc.1");
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("the backend takes the word: it fits the contract's limits for a version", () => {
  const schema = readFileSync(join(REPO, "schema", "pairing-api", "v1", "device.schema.json"), "utf8");
  const { minLength, maxLength } = (JSON.parse(/"version": (\{[^}]*\})/.exec(schema)![1]!) as { minLength: number; maxLength: number });
  const word = runningVersion(false, "0.0.0");
  assert.ok(word.length >= minLength && word.length <= maxLength && maxLength === 40);
});
