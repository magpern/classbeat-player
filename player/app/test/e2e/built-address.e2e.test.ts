// The app started with no setting at all pairs with the address in its own manifest (issue #1335): the
// built app copied beside a manifest as packaging/names.ts writes it, with the address of a fake backend on
// loopback (no network). No page can read that address or give another one. A package takes HTTPS only;
// packaging/check-package.ts starts one.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { manifest } from "../../packaging/names.ts";
import { askedFor } from "../../packaging/version.ts";
import { newToken, USER_CODE } from "../unit/pairing-tokens.ts";
import { APP_DIR, closeApp, launch } from "./launch.ts";

const T = { timeout: 120_000 };
type Pairing = Record<"pairingState" | "startPairing" | "unpair", (...args: unknown[]) => Promise<{ state: string }>>;

let folder: string;
let app: ElectronApplication;
let page: Page;
let server: Server;
let origin: string;
const seen: string[] = [];

before(async () => {
  assert.equal(process.env.PLAYER_BACKEND_ORIGIN, undefined, "this test starts the app with no setting");
  server = createServer((q, s) => {
    seen.push(`${q.method} ${q.url}`);
    s.writeHead(200, { "content-type": "application/json" });
    s.end(JSON.stringify({ device_code: newToken("dc"), user_code: USER_CODE, verification_uri: `${origin}/pair`, expires_in: 600, interval: 5 }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  folder = mkdtempSync(join(tmpdir(), "player-address-"));
  cpSync(join(APP_DIR, "dist"), join(folder, "dist"), { recursive: true });
  writeFileSync(join(folder, "package.json"), manifest(askedFor(undefined), origin));
  ({ app, page } = await launch({ page: "list", appDir: folder, args: ["--test-memory-keychain"] }));
  // No browser in a test: the page the app would open is recorded instead.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { openedPages: string[] }).openedPages = opened;
    shell.openExternal = async (url: string) => void opened.push(url);
  });
});
after(async () => {
  await closeApp(app);
  server?.closeAllConnections();
  server?.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

test("no page reads the address before pairing: not in what the shell answers, and not in the manifest", T, async () => {
  const held = await page.evaluate(async () => {
    const api = (window as unknown as { player: Pairing & Record<string, () => Promise<unknown>> }).player;
    const answers = await Promise.all([api.pairingState(), api.listView!(), api.updateStatus!()]);
    const file = await fetch(new URL("../package.json", location.href)).then((r) => r.text(), () => "refused");
    return { text: JSON.stringify(answers), file };
  });
  assert.equal(held.file, "refused");
  assert.equal((held.text + (await page.content())).includes(new URL(origin).host), false);
});

test("pairing goes to the address in the build, whatever the page sends with it", T, async () => {
  const got = await page.evaluate(async () => {
    const api = (window as unknown as { player: Pairing }).player;
    await api.startPairing("https://other.invalid", { backendOrigin: "https://other.invalid" });
    for (;;) {
      const v = await api.pairingState();
      if (v.state !== "starting") return v;
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  assert.deepEqual({ ...got, secondsLeft: 0 }, { state: "waiting", userCode: USER_CODE, page: `${origin}/pair`, secondsLeft: 0 });
  assert.deepEqual(seen, ["POST /api/pairing/start"]);
  assert.deepEqual(await app.evaluate(() => (globalThis as unknown as { openedPages: string[] }).openedPages), [`${origin}/pair`]);
  // The attempt ends here, before its first poll is due.
  await page.evaluate(() => (window as unknown as { player: Pairing }).player.unpair());
});
