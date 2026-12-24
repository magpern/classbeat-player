// The server's address in the build (issue #1335): what a package is given and refuses, which address the
// app pairs with, and that a pairing stays with the server that gave it when a later release has another
// address. The shell's own setup runs here, with a stand-in for Electron, `fetch` and the time. No network.
// The real packages are started by packaging/check-package.ts, on the system each is for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { ADDRESS_SETTING, addressFor, releaseAddress } from "../../packaging/address.ts";
import { addressProblems, beginning } from "../../packaging/check-address.ts";
import { manifest } from "../../packaging/names.ts";
import type { Report } from "../../packaging/report.ts";
import { askedFor } from "../../packaging/version.ts";
import { serverAddress } from "../../src/core/pairing/origin.ts";
import { NOTICE_TEXT } from "../../src/core/pairing/view.ts";
import type { PairingService } from "../../src/main/pairing/service.ts";
import { credentialOf } from "../../src/main/sync/link.ts";
import { fakeSafe } from "./mix-fakes.ts";
import { ANN_ID, newToken, USER_CODE } from "./pairing-tokens.ts";

const APP = join(import.meta.dirname, "..", "..");
const A = "https://a.example.test";
const B = "https://b.example.test:8443";
/** None of these is an address that a package takes. */
const NOT_VALID = ["", " ", "b.example.test", "http://b.example.test", "http://127.0.0.1:8000", `${B}/api`, `${B}?x`, `${B}#x`, "https://u:hidden@b.example.test", "HTTPS://B.Example.Test", `${B}\n${A}`];

let root: string;
const electron = { getPath: () => join(root, "data"), getAppPath: () => join(root, "app"), getVersion: () => "1.2.3", isPackaged: true, commandLine: { hasSwitch: () => false } };
const opened: string[] = [];
(globalThis as unknown as { __electron: unknown }).__electron = { app: electron, safeStorage: fakeSafe(), shell: { openExternal: async (url: string) => void opened.push(url) } };
registerHooks({
  resolve: (name, context, next) =>
    name === "electron" ? { url: "data:text/javascript,export const { app, safeStorage, shell } = globalThis.__electron;", format: "module", shortCircuit: true } : next(name, context),
});
const { ORIGIN_SETTING, setupPairing } = await import("../../src/main/pairing/setup.ts");

interface Asked {
  readonly at: string;
  readonly route: string;
  /** Everything else that was sent: the headers and the body. */
  readonly sent: string;
}
let asked: Asked[];
let expired: boolean;
let running: PairingService[];
const TOKENS = { [A]: newToken("dev"), [B]: newToken("dev") };
const saved = { fetch: globalThis.fetch, setting: process.env[ORIGIN_SETTING] };

/** Two servers, each with its own token; the account has the same id on both. */
async function servers(url: URL, init: RequestInit): Promise<Response> {
  const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
  asked.push({ at: url.origin, route: `${init.method} ${url.pathname}`, sent: JSON.stringify([init.headers, init.body]) });
  if (url.pathname === "/api/pairing/start") return json(200, { device_code: newToken("dc"), user_code: USER_CODE, verification_uri: `${url.origin}/pair`, expires_in: 600, interval: 5 });
  if (url.pathname === "/api/pairing/token") return json(200, { device_token: TOKENS[url.origin as typeof A], email: "ann@example.test", account_id: ANN_ID });
  if (init.method === "DELETE") return new Response(null, { status: 204 });
  return expired ? json(401, { error: "token_expired" }) : json(200, { device: { name: "Studio" }, account_id: ANN_ID });
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** Installs a build with this in its manifest, in place of the one before, and starts it on the same data folder. */
async function started(build: string): Promise<PairingService> {
  for (const s of running.splice(0)) s.stop();
  writeFileSync(join(root, "app", "package.json"), build);
  const s = setupPairing();
  running.push(s);
  await flush();
  return s;
}
const release = (address: string | null): string => manifest(askedFor("1.2.3"), address);
async function pair(s: PairingService): Promise<void> {
  s.start();
  await flush();
  mock.timers.tick(6000);
  await flush();
  assert.equal(s.view().state, "paired");
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
  root = mkdtempSync(join(tmpdir(), "cbp-address-"));
  for (const d of ["data", "app"]) mkdirSync(join(root, d));
  [asked, expired, running] = [[], false, []];
  opened.length = 0;
  globalThis.fetch = servers as unknown as typeof fetch;
  delete process.env[ORIGIN_SETTING];
});
afterEach(() => {
  for (const s of running) s.stop();
  mock.timers.reset();
  globalThis.fetch = saved.fetch;
  if (saved.setting === undefined) delete process.env[ORIGIN_SETTING];
  else process.env[ORIGIN_SETTING] = saved.setting;
  rmSync(root, { recursive: true, force: true });
});

test("the setting wins as soon as it is there, and neither value ever stands in for the other", () => {
  const ok = (origin: string) => ({ ok: true, origin });
  assert.deepEqual(serverAddress(undefined, A, false), ok(A));
  assert.deepEqual(serverAddress(B, A, false), ok(B));
  assert.deepEqual(serverAddress(B, undefined, false), ok(B));
  assert.equal(serverAddress(undefined, undefined, false).ok, false);
  for (const bad of NOT_VALID) {
    assert.equal(serverAddress(bad, A, false).ok, false, `the setting ${JSON.stringify(bad)}`);
    assert.equal(serverAddress(undefined, bad, false).ok, false, `the build ${JSON.stringify(bad)}`);
  }
  for (const odd of [null, 5, {}, [A], true]) assert.equal(serverAddress(undefined, odd, false).ok, false);
});

test("a package is made with a valid address or with none; a value that is not valid makes no package, and is not repeated", () => {
  assert.equal(ADDRESS_SETTING, ORIGIN_SETTING);
  assert.equal(addressFor(undefined), null);
  assert.equal(addressFor(` ${A}/ `), A);
  const packaged = (setting: string | undefined): Record<string, unknown> => {
    const folder = mkdtempSync(join(root, "package-"));
    mkdirSync(join(folder, "resources", "app", "dist"), { recursive: true });
    for (const f of ["electron", "resources/default_app.asar", "resources/app/dist/main.cjs"]) writeFileSync(join(folder, f), "x");
    const env: NodeJS.ProcessEnv = { ...process.env, PLAYER_VERSION: "1.2.3" };
    if (setting !== undefined) env[ADDRESS_SETTING] = setting;
    execFileSync(process.execPath, [join(APP, "packaging", "name-package.ts"), folder], { stdio: "pipe", env });
    return JSON.parse(readFileSync(join(folder, "resources", "app", "package.json"), "utf8")) as Record<string, unknown>;
  };
  const bare = { name: "classbeat-player", version: "1.2.3", main: "dist/main.cjs" };
  assert.deepEqual(packaged(undefined), bare);
  assert.deepEqual(packaged(B), { ...bare, backendOrigin: B });
  assert.throws(() => packaged("http://b.example.test"), /PLAYER_BACKEND_ORIGIN is not a server's address/);
  for (const bad of NOT_VALID) {
    const refused = (e: Error): boolean => /^PLAYER_BACKEND_ORIGIN is (?:empty|not a server's address)/.test(e.message) && !e.message.includes("hidden");
    assert.throws(() => addressFor(bad), refused, JSON.stringify(bad));
    assert.throws(() => releaseAddress("true", bad), refused, JSON.stringify(bad));
  }
  assert.throws(() => releaseAddress("true", undefined), /is empty/);
  assert.equal(releaseAddress("false", A), "");
});

test("a release takes only an address that the phone apps take too; the desktop's own rule stays as it is", () => {
  for (const host of ["https://*.example.test", "https://my_host.example.test", "https://[::1]"]) {
    assert.equal(addressFor(host), host);
    assert.throws(() => releaseAddress("true", host), (e: Error) => /^PLAYER_BACKEND_ORIGIN is not a server's address that the phone apps take/.test(e.message) && !e.message.includes(host));
    assert.equal(releaseAddress("false", host), "");
  }
  assert.equal(releaseAddress("true", `${A}/`), A);
  assert.equal(releaseAddress("true", "https://a-1.example.test:8443"), "https://a-1.example.test:8443");
});

test("a package with an address pairs with it, started with no setting, and shows it only as the page to open", async () => {
  const s = await started(release(A));
  const views = [s.view(), s.start()];
  await flush();
  assert.deepEqual(opened, [`${A}/pair`]);
  assert.deepEqual(s.view(), { state: "waiting", userCode: USER_CODE, page: `${A}/pair`, secondsLeft: 600 });
  mock.timers.tick(6000);
  await flush();
  views.push(s.view());
  assert.equal(s.view().state, "paired");
  assert.equal(JSON.stringify(views).includes("a.example.test"), false);
  assert.deepEqual([...new Set(asked.map((q) => q.at))], [A]);
});

test("the setting is used in place of the build's address; one that is not valid asks no server", async () => {
  process.env[ORIGIN_SETTING] = B;
  await pair(await started(release(A)));
  assert.deepEqual([...new Set(asked.map((q) => q.at))], [B]);
  running[0]!.unpair();
  await flush();
  asked = [];
  for (const bad of NOT_VALID) {
    process.env[ORIGIN_SETTING] = bad;
    assert.deepEqual((await started(release(A))).start(), { state: "unpaired", message: NOTICE_TEXT.no_server }, JSON.stringify(bad));
  }
  assert.deepEqual(asked, []);
});

test("a build with no address, with one that is not valid, or with a manifest that cannot be read says so and asks no server", async () => {
  const builds = [release(null), ...NOT_VALID.map(release), "not json", "null", JSON.stringify({ backendOrigin: { origin: A } })];
  for (const build of builds) assert.deepEqual((await started(build)).start(), { state: "unpaired", message: NOTICE_TEXT.no_server }, build);
  await started(release(A));
  rmSync(join(root, "app", "package.json"));
  assert.deepEqual(setupPairing().start(), { state: "unpaired", message: NOTICE_TEXT.no_server });
  assert.deepEqual(asked, []);
});

test("a later release with another address: the pairing stays with the server that gave it, and the new one never gets its token", async () => {
  await pair(await started(release(A)));
  const before = credentialOf(running[0]!);
  asked = [];
  const s = await started(release(B));
  assert.equal(s.view().state, "paired");
  // What class sync and live sessions take the address from.
  assert.equal(s.credential()?.record.origin, A);
  assert.deepEqual(credentialOf(s), before);
  // Paired, so Pair does nothing; Unpair gives the token back to its own server.
  s.start();
  s.unpair();
  await flush();
  assert.deepEqual(asked.map((q) => `${q.at} ${q.route}`), [`${A} GET /api/player/device`, `${A} DELETE /api/player/device`]);
  await pair(s);
  const toB = asked.filter((q) => q.at === B);
  assert.ok(toB.length > 0);
  assert.equal(JSON.stringify(toB).includes(TOKENS[A]), false);
  // The same account id on another server is another account to everything that is stored.
  assert.notEqual(credentialOf(s)?.account, before?.account);
});

test("a later release with another address and a pairing that ran out: pairing again goes to the new server, without the old token", async () => {
  await pair(await started(release(A)));
  expired = true;
  asked = [];
  const s = await started(release(B));
  assert.deepEqual([s.view().state, "pairAgain" in s.view() && (s.view() as { pairAgain: boolean }).pairAgain], ["paired", true]);
  expired = false;
  await pair(s);
  assert.equal(s.credential()?.record.origin, B);
  assert.deepEqual(asked.filter((q) => q.at === A).map((q) => q.route), ["GET /api/player/device"]);
  assert.equal(JSON.stringify(asked.filter((q) => q.at === B)).includes(TOKENS[A]), false);
});

test("the address is named in the app's main process only: no page and no preload has it", () => {
  const src = join(APP, "src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:ts|html)$/.test(f));
  const named = files.filter((f) => /BUILT_ADDRESS|ORIGIN_SETTING|backendOrigin|PLAYER_BACKEND_ORIGIN|serverAddress/.test(readFileSync(join(src, f), "utf8")));
  assert.deepEqual(named.map((f) => f.replaceAll("\\", "/")).sort(), ["core/clean-start.ts", "core/pairing/origin.ts", "main/pairing/setup.ts"]);
});

test("the package check tells an address that is used from one that is not", () => {
  const report = (asStarted: string, variablesAtStart: string[] = []): Report => ({ asStarted, variablesAtStart }) as unknown as Report;
  const [used, none] = [report(NOTICE_TEXT.unreachable), report(NOTICE_TEXT.no_server)];
  assert.deepEqual(addressProblems(used, ["TLS"], true), []);
  assert.deepEqual(addressProblems(none, [], false), []);
  assert.equal(addressProblems(none, [], true).length, 2);
  assert.equal(addressProblems(used, ["TLS"], false).length, 2);
  for (const taken of [[], ["not TLS"], ["TLS", "not TLS"]]) assert.equal(addressProblems(used, taken, true).length, 1);
  assert.equal(addressProblems(none, ["TLS"], false).length, 1);
  assert.equal(addressProblems(report(NOTICE_TEXT.unreachable, [ADDRESS_SETTING]), ["TLS"], true).length, 1);
  assert.deepEqual([[0x16, 0x03, 0x01], [0x47, 0x45, 0x54], []].map((b) => beginning(Uint8Array.from(b))), ["TLS", "not TLS", "not TLS"]);
});
