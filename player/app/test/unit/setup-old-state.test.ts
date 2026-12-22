// How the shell puts the old state's end and a change of account together (#1136), by behaviour: the
// real main/sync/setup.ts and main/mix/setup.ts, with a stand-in for Electron that gives a temporary
// data folder and a fake safeStorage. No network, no real account, no Electron.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { INDEX_DIR } from "../../src/main/music-files/index-store.ts";
import type { PairingChange, PairingService } from "../../src/main/pairing/service.ts";
import { createPlays } from "../../src/main/mix/plays.ts";
import { keychainVault } from "../../src/main/mix/vault.ts";
import { OLD_DIRS } from "../../src/main/sync/old-state.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { ACCT, fakeSafe, OTHER } from "./mix-fakes.ts";
import { newToken, ORIGIN } from "./pairing-tokens.ts";

let data: string;
const electron = {
  app: { getPath: (n: string) => (n === "userData" ? data : assert.fail(n)), isPackaged: true, commandLine: { hasSwitch: () => false } },
  safeStorage: fakeSafe(),
};
(globalThis as unknown as { __electron: typeof electron }).__electron = electron;
registerHooks({
  resolve: (name, context, next) =>
    name === "electron" ? { url: "data:text/javascript,export const { app, safeStorage } = globalThis.__electron;", format: "module", shortCircuit: true } : next(name, context),
});
const { CACHE_DIR, setupSync } = await import("../../src/main/sync/setup.ts");
const { setupMix } = await import("../../src/main/mix/setup.ts");

let sync: SyncService | null;
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "cbp-setup-"));
  sync = null;
});
afterEach(() => {
  sync?.stop();
  rmSync(data, { recursive: true, force: true });
});

/** A pairing whose account is not known, so nothing asks a server; `seen` runs each time anyone looks at it. */
function pairing(seen: () => void = () => undefined) {
  const listeners: ((c: PairingChange) => void)[] = [];
  const did = { identify: 0 };
  const service: Partial<PairingService> = {
    credential: () => (seen(), { record: { origin: ORIGIN, token: newToken("dev"), email: null, accountId: null }, expired: false }) as never,
    keychainAvailable: () => (seen(), true),
    watch: (l) => (seen(), void listeners.push(l)),
    identify: () => void did.identify++,
  };
  return { did, service: service as PairingService, change: (c: PairingChange) => listeners.forEach((l) => l(c)) };
}

test("the old folders are gone before sync looks at the pairing for the first time, and this version uses neither of their names", () => {
  for (const d of OLD_DIRS) {
    mkdirSync(join(data, d));
    writeFileSync(join(data, d, "x.json"), "x");
  }
  const left: string[][] = [];
  const p = pairing(() => left.push(OLD_DIRS.filter((d) => existsSync(join(data, d)))));
  sync = setupSync(p.service, () => undefined);
  assert.ok(left.length > 0, "sync looked");
  assert.deepEqual(left.flat(), []);
  assert.equal(p.did.identify, 1, "an account not known is asked for");
  for (const d of [CACHE_DIR, INDEX_DIR]) assert.ok(!OLD_DIRS.includes(d), d);
});

for (const change of ["forgotten", "replaced"] as const) {
  test(`${change}: every account's Swedebeat token, key and mixes go; an account not known yet leaves them`, async () => {
    const p = pairing();
    setupMix(p.service, createPlays());
    const vault = keychainVault(electron.safeStorage, data, process.platform);
    for (const a of [ACCT, OTHER]) {
      vault.saveToken(a, "t");
      vault.createKey(a);
      mkdirSync(join(data, "mixes", a), { recursive: true });
    }
    const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));
    for (const c of ["identified", "paired"] as const) p.change(c);
    await settle();
    assert.deepEqual(vault.accounts().toSorted(), [ACCT, OTHER]);
    p.change(change);
    await settle();
    assert.deepEqual(vault.accounts(), []);
    for (const a of [ACCT, OTHER]) assert.equal(existsSync(join(data, "mixes", a)), false);
  });
}

test("what an older version kept under a key made from the email goes at the setup itself", () => {
  const vault = keychainVault(electron.safeStorage, data, process.platform);
  vault.saveToken(OTHER, "t");
  setupMix(pairing().service, createPlays());
  assert.deepEqual(vault.accounts(), []);
});
