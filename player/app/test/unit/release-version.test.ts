// A release knows its own version (issue #1309): from the setting that the release workflow gives to the
// package's own manifest, and from there to the update check on a local feed (a server on loopback). The
// real packages are checked by packaging/check-package.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { askedFor, otherThan, systemDetails, versionProblems } from "../../packaging/version.ts";
import { runningVersion } from "../../src/core/update/running.ts";
import { DEFAULT_SETTINGS } from "../../src/core/update/settings.ts";
import { RELEASE_PAGE_PREFIX } from "../../src/core/update/status.ts";
import { createFeedFetch } from "../../src/main/update/feed-fetch.ts";
import { createUpdateService } from "../../src/main/update/service.ts";

const APP = join(import.meta.dirname, "..", "..");

/** The version in the manifest of a package made with this setting; the framework gives the app that one. */
function packaged(setting: string | undefined): string {
  const root = mkdtempSync(join(tmpdir(), "player-version-"));
  try {
    mkdirSync(join(root, "resources", "app", "dist"), { recursive: true });
    for (const f of ["electron", "resources/default_app.asar", "resources/app/dist/main.cjs"]) writeFileSync(join(root, f), "x");
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.PLAYER_VERSION;
    if (setting !== undefined) env.PLAYER_VERSION = setting;
    execFileSync(process.execPath, [join(APP, "packaging", "name-package.ts"), root], { stdio: "pipe", env });
    return (JSON.parse(readFileSync(join(root, "resources", "app", "package.json"), "utf8")) as { version: string }).version;
  } finally {
    rmSync(root, { recursive: true });
  }
}

/** What the update check of a player of this version says, with these releases on a local feed. */
async function check(current: string, releases: readonly string[], prereleases: boolean) {
  const agents: (string | undefined)[] = [];
  const server = createServer((q, s) => {
    agents.push(q.headers["user-agent"]);
    s.end(JSON.stringify(releases.map((v) => ({ tag_name: `player-v${v}`, draft: false, prerelease: false, published_at: "2026-12-24T10:00:00Z" }))));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const opened: string[] = [];
  try {
    const service = createUpdateService({
      current,
      // The player asks an https: address only; the test sends that request to the local feed.
      fetchFeed: createFeedFetch(current, (_url, init) => fetch(local, init)),
      store: { load: () => ({ ...DEFAULT_SETTINGS, prereleases }), save: () => undefined },
      classOpen: () => false,
      openPage: (a) => void opened.push(a),
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    service.start();
    await service.idle();
    service.openReleasePage();
    const v = service.view()!;
    assert.deepEqual(agents, [`classbeat-player/${current}`]);
    return { kind: v.kind, current: v.current, notice: v.notice, opened };
  } finally {
    server.close();
  }
}

test("a package made for a version is offered a newer one, and not its own or an older one", async () => {
  // [made for, on the feed, "Pre-releases" on, offered]
  const cases: [string, string[], boolean, string | null][] = [
    ["1.2.3", ["1.2.3"], false, null],
    ["1.2.3", ["1.2.4", "1.2.3"], false, "1.2.4"],
    ["1.2.3", ["1.2.2", "0.9.0"], false, null],
    ["1.2.3", [], false, null],
    // Pre-releases only when the user asked for them (ADR 0014 section 1), whatever is installed.
    ["1.2.3", ["1.3.0-rc.1", "1.2.3"], false, null],
    ["1.2.3", ["1.3.0-rc.1", "1.2.3"], true, "1.3.0-rc.1"],
    ["1.2.3", ["1.2.3-rc.1"], true, null],
    ["1.3.0-rc.1", ["1.3.0-rc.1"], true, null],
    ["1.3.0-rc.1", ["1.3.0-rc.2"], false, null],
    ["1.3.0-rc.1", ["1.3.0-rc.2"], true, "1.3.0-rc.2"],
    ["1.3.0-rc.1", ["1.3.0"], false, "1.3.0"],
  ];
  for (const [made, feed, pre, offered] of cases) {
    const current = runningVersion(true, packaged(made));
    const want = { kind: offered === null ? "up to date" : "newer", current: made, notice: offered, opened: offered === null ? [] : [RELEASE_PAGE_PREFIX + offered] };
    assert.deepEqual(await check(current, feed, pre), want, `${made} with ${feed.join(", ")}, pre-releases ${pre}`);
  }
});

test("a build made without a version says that it is a development build and is offered nothing", async () => {
  // An unpackaged run has the number of player/app/package.json, which is no version of a release.
  const unpackaged = (JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { version: string }).version;
  for (const current of [runningVersion(true, packaged(undefined)), runningVersion(false, unpackaged)]) {
    assert.equal(current, "development");
    for (const pre of [false, true]) {
      assert.deepEqual(await check(current, ["99.0.0", "99.0.0-rc.1"], pre), { kind: "could not check", current: "development", notice: null, opened: [] });
    }
  }
});

test("a setting that is there but is no version makes no package", () => {
  for (const bad of ["", "development", "1.2", "v1.2.3", "player-v1.2.3", "01.2.3", "1.2.3 ", "1.2.3\n", "1.2.3;id", "70000.0.0"]) {
    assert.throws(() => askedFor(bad), /PLAYER_VERSION is not a version/, JSON.stringify(bad));
  }
  assert.throws(() => packaged(""), /PLAYER_VERSION is not a version/);
});

test("the package check tells every version from another with the same numbers", () => {
  for (const setting of ["1.2.3", "1.2.3-rc.1", "0.0.1-dry-run.g0123456789ab", undefined]) {
    const want = askedFor(setting);
    const other = otherThan(want);
    const says = (app: string, updates: string) => ({ versions: { app, updates } });
    assert.equal(other.numbers, want.numbers);
    assert.deepEqual(versionProblems(says(want.text, want.text), want), []);
    assert.deepEqual(versionProblems(says(other.text, want.text), want), ["version (app)"]);
    assert.deepEqual(versionProblems(says(want.text, other.text), want), ["version (updates)"]);
    for (const platform of ["darwin", "win32"]) assert.notDeepEqual(systemDetails(platform, want), systemDetails(platform, other));
  }
  // An answer that is missing is no pass.
  assert.equal(versionProblems({} as Parameters<typeof versionProblems>[0], askedFor("1.2.3")).length, 2);
});
