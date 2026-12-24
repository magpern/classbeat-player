// The shell's hardening settings, checked without Electron (the e2e test checks the live windows).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CSP, LIST_CSP, ROOM_CSP, isAllowedRequest, secureWebPreferences } from "../../src/main/web-preferences.ts";
import { APP_SCHEME, APP_SCHEME_PRIVILEGES } from "../../src/core/app-address.ts";
import { MIX_SCHEME, MIX_SCHEME_PRIVILEGES } from "../../src/core/mix/scheme-policy.ts";
import { LOCAL_SCHEME, LOCAL_SCHEME_PRIVILEGES } from "../../src/core/music-files/local-scheme-policy.ts";
import { createLocalPlays } from "../../src/main/local/local-plays.ts";
import type { LivePlay } from "../../src/main/web-preferences.ts";
import { REPO } from "./fixtures.ts";

/** Every source file under `dir`. */
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|html)$/.test(e.name) ? [join(dir, e.name)] : []));

const APP = join(REPO, "player", "app");

test("web preferences: isolation, sandbox, no Node, no webview", () => {
  const p = secureWebPreferences("/x/preload.cjs");
  assert.equal(p.preload, "/x/preload.cjs");
  assert.equal(p.contextIsolation, true);
  assert.equal(p.sandbox, true);
  assert.equal(p.nodeIntegration, false);
  assert.equal(p.nodeIntegrationInWorker, false);
  assert.equal(p.nodeIntegrationInSubFrames, false);
  assert.equal(p.webSecurity, true);
  assert.equal(p.allowRunningInsecureContent, false);
  assert.equal(p.webviewTag, false);
  assert.equal(p.navigateOnDragDrop, false);
});

/** A policy as a map of directive to its sources. */
const directives = (csp: string): Map<string, string> =>
  new Map(csp.split("; ").map((x) => [x.split(" ")[0]!, x.split(" ").slice(1).join(" ")]));

// The presenter's whole policy, pinned as an allowlist: a directive added, dropped or widened fails
// here. Style comes only from the app's own presenter.css (#682); fonts stay off.
const PRESENTER_POLICY: readonly (readonly [string, string])[] = [
  ["default-src", "'none'"],
  ["script-src", "'self'"],
  ["style-src", "'self'"],
  ["img-src", "'none'"],
  ["font-src", "'none'"],
  ["connect-src", "'none'"],
  ["media-src", "'none'"],
  ["object-src", "'none'"],
  ["frame-src", "'none'"],
  ["worker-src", "'none'"],
  ["manifest-src", "'none'"],
  ["base-uri", "'none'"],
  ["form-action", "'none'"],
];

test("CSP: nothing by default, scripts and style only from the app, no font, no network, no media", () => {
  assert.deepEqual([...directives(CSP)], PRESENTER_POLICY);
  assert.doesNotMatch(CSP, /unsafe-|nonce-|sha\d+-|https?:|data:|blob:|filesystem:|\*/);
});

test("the class list's policy is the presenter's with the app's own fonts, nothing else", () => {
  const list = PRESENTER_POLICY.map(([k, v]) => [k, k === "font-src" ? "'self'" : v]);
  assert.deepEqual([...directives(LIST_CSP)], list);
});

test("the room's policy is the class list's with media from cbp-mix: and cbp-local: only, nothing else (issues #693, #921)", () => {
  const room = PRESENTER_POLICY.map(([k, v]) => [k, k === "font-src" ? "'self'" : k === "media-src" ? "cbp-mix: cbp-local:" : v]);
  assert.deepEqual([...directives(ROOM_CSP)], room);
  // No other page may load either scheme: neither is bypassCSP, and only the room names them.
  for (const p of [CSP, LIST_CSP]) assert.doesNotMatch(p, /cbp-mix|cbp-local/);
});

test("the app's own scheme has exactly one privilege, and the two for sound exactly their four, never bypassCSP", () => {
  assert.equal(APP_SCHEME, "cbp-app");
  assert.deepEqual(APP_SCHEME_PRIVILEGES, { standard: true });
  assert.ok(Object.isFrozen(APP_SCHEME_PRIVILEGES));
  assert.equal(MIX_SCHEME, "cbp-mix");
  assert.deepEqual(Object.entries(MIX_SCHEME_PRIVILEGES).sort(), [["secure", true], ["standard", true], ["stream", true], ["supportFetchAPI", true]]);
  assert.ok(Object.isFrozen(MIX_SCHEME_PRIVILEGES));
  assert.equal(LOCAL_SCHEME, "cbp-local");
  assert.deepEqual(Object.entries(LOCAL_SCHEME_PRIVILEGES).sort(), [["secure", true], ["standard", true], ["stream", true], ["supportFetchAPI", true]]);
  assert.ok(Object.isFrozen(LOCAL_SCHEME_PRIVILEGES));
  // The one registration passes exactly these three schemes with these objects, and nothing in the
  // source names bypassCSP or another privileged scheme.
  const scheme = readFileSync(join(APP, "src", "main", "hardening.ts"), "utf8");
  const reg = /registerSchemesAsPrivileged\(\[([^\]]*)\]\)/.exec(scheme);
  assert.ok(reg, "one registration");
  assert.deepEqual(
    reg[1]!.split("\n").map((l) => l.trim()).filter((l) => l !== ""),
    ["{ scheme: APP_SCHEME, privileges: { ...APP_SCHEME_PRIVILEGES } },", "{ scheme: MIX_SCHEME, privileges: { ...MIX_SCHEME_PRIVILEGES } },", "{ scheme: LOCAL_SCHEME, privileges: { ...LOCAL_SCHEME_PRIVILEGES } },"],
  );
  assert.equal(scheme.match(/registerSchemesAsPrivileged/g)?.length, 1);
  assert.equal(scheme.match(/protocol\.handle\(/g)?.length, 3);
  assert.match(scheme, /protocol\.handle\(APP_SCHEME, /);
  assert.match(scheme, /protocol\.handle\(MIX_SCHEME, /);
  assert.match(scheme, /protocol\.handle\(LOCAL_SCHEME, /);
  assert.doesNotMatch(scheme, /protocol\.(register\w*Protocol|intercept\w*)\(/);
  for (const f of walk(join(APP, "src"))) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /bypassCSP|corsEnabled|allowServiceWorkers|codeCache|allowExtensions/, f);
    if (!f.endsWith(join("main", "hardening.ts"))) assert.doesNotMatch(text, /registerSchemesAsPrivileged|protocol\.(handle|register\w*Protocol|intercept\w*)\(/, f);
  }
});

test("presenter.html carries exactly that CSP, before any script", () => {
  const html = readFileSync(join(APP, "src", "renderer", "presenter.html"), "utf8");
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  assert.ok(m, "CSP meta tag missing");
  assert.equal(m[1], CSP);
  assert.ok(html.indexOf("Content-Security-Policy") < html.indexOf("<script"));
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, "inline script");
  assert.doesNotMatch(html, /\son[a-z]+=/i, "inline event handler");
  assert.doesNotMatch(html, /<style|\sstyle=/i, "inline style");
  const sheets = [...html.matchAll(/<link\b[^>]*>/g)].map((x) => x[0]);
  assert.deepEqual(sheets, ['<link rel="stylesheet" href="presenter.css">'], "one bundled style sheet");
});

test("production enables Chromium's sandbox unless an unpackaged build has the test-only --no-sandbox switch", () => {
  const main = readFileSync(join(APP, "src", "main", "main.ts"), "utf8");
  const hardening = readFileSync(join(APP, "src", "main", "hardening.ts"), "utf8");
  assert.match(hardening, /^export function enableSandboxUnlessTest\(\): void \{\n {2}if \(app\.isPackaged \|\| !app\.commandLine\.hasSwitch\("no-sandbox"\)\) app\.enableSandbox\(\);\n\}$/m);
  assert.match(main, /^if \(!goesOn \|\| !app\.requestSingleInstanceLock\(\)\) \{\n {2}app\.quit\(\);\n\} else \{$/m, "a process that ends starts nothing");
  const call = main.indexOf("\nenableSandboxUnlessTest();\n");
  assert.ok(call > 0, "main.ts does not call it");
  assert.ok(call < main.indexOf("app.whenReady"), "it must run before the app is ready");
  assert.doesNotMatch(main + hardening, /commandLine\.appendSwitch\(["']no-sandbox/, "the app never turns the sandbox off itself");
});

test("the framework makes no request of its own: no host for it, and no language for its spell checker", () => {
  const main = readFileSync(join(APP, "src", "main", "main.ts"), "utf8");
  const hardening = readFileSync(join(APP, "src", "main", "hardening.ts"), "utf8");
  const body = /^export function keepFrameworkOffline\(\): void \{\n([^]*?)^\}$/m.exec(hardening)?.[1] ?? "";
  assert.match(body, /^ {2}app\.commandLine\.appendSwitch\("host-resolver-rules", "MAP \* ~NOTFOUND"\);\n {2}app\.commandLine\.appendSwitch\("no-proxy-server"\);$/m);
  assert.match(body, /^ {2}app\.on\("session-created", \(ses\) => \{\n {4}ses\.setSpellCheckerLanguages\(\[\]\);\n {4}ses\.setSpellCheckerEnabled\(false\);\n {2}\}\);$/m);
  const call = main.indexOf("\nkeepFrameworkOffline();\n");
  assert.ok(call > 0 && call < main.indexOf("app.whenReady"), "before the app is ready");
  // The only switches that the app sets itself.
  assert.equal(walk(join(APP, "src")).filter((f) => /appendSwitch|appendArgument/.test(readFileSync(f, "utf8"))).length, 1);
});

/** A request that no page made, as the shell opens a page; test/unit/app-address.test.ts asks for the pages too. */
const allowed = (url: string, webContentsId?: number, live?: LivePlay, liveLocal?: LivePlay): boolean => isAllowedRequest({ url, method: "GET", webContentsId }, live, liveLocal);

test("requests: only the application's own files, and a live play from its own renderer", () => {
  const id = "0123456789abcdef0123456789abcdef";
  const live = (i: string, wc: number): boolean => i === id && wc === 7;
  assert.equal(allowed("cbp-app://presenter/presenter.html"), true);
  assert.equal(allowed("cbp-app://presenter/presenter.html", 3, live), true);
  for (const url of ["https://example.invalid/", "http://127.0.0.1/", "ws://x/", "file:///etc/passwd", "file:///opt/app/dist/presenter.html", "file:///opt/app/dist/presenter.js", "cbp-app://presenter/main.cjs", "data:text/html,x", "devtools://devtools/x"]) {
    assert.equal(allowed(url), false, url);
    assert.equal(allowed(url, 7, () => true), false, url);
  }
  // cbp-mix: exactly one shape, from the play's own renderer, while the play is live.
  assert.equal(allowed(`cbp-mix://play/${id}`, 7, live), true);
  assert.equal(allowed(`cbp-mix://play/${id}`, 8, live), false, "another renderer");
  assert.equal(allowed(`cbp-mix://play/${id}`, undefined, live), false, "no renderer");
  assert.equal(allowed(`cbp-mix://play/${id}`, 7), false, "no registry");
  assert.equal(allowed(`cbp-mix://play/${"f".repeat(32)}`, 7, live), false, "a stale id");
  for (const url of [`cbp-mix://play/${id}?x=1`, `cbp-mix://play/${id}/`, `cbp-mix://play/${id}#x`, `cbp-mix://other/${id}`, `cbp-mix://play/${id.toUpperCase()}`, `cbp-mix://play/${id}0`, `CBP-MIX://play/${id}`, "cbp-mix://play/mix-1"]) {
    assert.equal(allowed(url, 7, () => true), false, url);
  }
});

test("requests: a cbp-local: play only from its own renderer while live; ended, unknown and signed-out ids are cancelled (issue #921)", () => {
  let n = 0;
  // Ids with letters, so an upper-case copy differs.
  const plays = createLocalPlays(() => Buffer.alloc(16, 0xa0 + ++n));
  const liveLocal = (i: string, wc: number): boolean => plays.liveFrom(i, wc) !== null;
  const a = plays.begin({ webContentsId: 7, account: "acct-a", loadId: 1, songIndex: 0, sha256: "a".repeat(64), size: 10 });
  const b = plays.begin({ webContentsId: 7, account: "acct-a", loadId: 1, songIndex: 1, sha256: "b".repeat(64), size: 10 });
  const url = (id: string): string => `cbp-local://play/${id}`;
  assert.equal(allowed(url(a.id), 7, undefined, liveLocal), true);
  assert.equal(allowed(url(b.id), 7, undefined, liveLocal), true, "two songs overlap");
  assert.equal(allowed(url(a.id), 8, undefined, liveLocal), false, "another window");
  assert.equal(allowed(url(a.id), undefined, undefined, liveLocal), false, "no renderer");
  assert.equal(allowed(url(a.id), 7), false, "no registry");
  assert.equal(allowed(url("f".repeat(32)), 7, undefined, liveLocal), false, "an unknown id");
  // An id of one scheme is never a play of the other.
  assert.equal(allowed(`cbp-mix://play/${a.id}`, 7, () => false, liveLocal), false, "a local id as a mix URL");
  assert.equal(allowed(url(a.id), 7, () => true), false, "a mix registry does not admit a local URL");
  for (const u of [`${url(a.id)}?x=1`, `${url(a.id)}/`, `${url(a.id)}#x`, `cbp-local://other/${a.id}`, url(a.id.toUpperCase()), `${url(a.id)}0`, `CBP-LOCAL://play/${a.id}`, "cbp-local://play/song-1", "cbp-local:///etc/passwd"]) {
    assert.equal(allowed(u, 7, undefined, () => true), false, u);
  }
  plays.end(a.id);
  assert.equal(allowed(url(a.id), 7, undefined, liveLocal), false, "an ended play");
  assert.equal(allowed(url(b.id), 7, undefined, liveLocal), true);
  plays.endAccount("acct-a");
  assert.equal(allowed(url(b.id), 7, undefined, liveLocal), false, "after sign-out");
  const c = plays.begin({ webContentsId: 7, account: "acct-a", loadId: 2, songIndex: 0, sha256: "c".repeat(64), size: 10 });
  plays.endFor(7);
  assert.equal(allowed(url(c.id), 7, undefined, liveLocal), false, "after the window closed");
});
