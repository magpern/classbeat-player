// Tests scripts/shared-imports.mjs (issue #1166): what counts as a use, and that the real repository's
// packages are found to use what they are known to use. No network; reads the working tree only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PACKAGES, affected, code, hits, index, tokens } from "./shared-imports.mjs";

const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
const paths = (src, file = "x.ts") => tokens(code(file, src)).map((t) => t.p);

describe("what counts as a use", () => {
  it("takes imports, string paths and segment lists", () => {
    assert.deepEqual(paths(`import a from "../../web/src/a.ts"; read("schema/live/v1/x.json"); join(REPO, "player", "app", "src")`), [
      "../../web/src/a.ts",
      "schema/live/v1/x.json",
      "player/app/src",
    ]);
    assert.deepEqual(paths(`SCHEMA = HERE / "schema" / "live" / "v1"`, "x.py"), ["schema/live/v1"]);
    assert.deepEqual(paths(`join(dir, "..", "..", "web", "x.ts")`), ["../../web/x.ts", "web/x.ts"]);
  });
  it("ignores comments, prose with no path and a bare ..", () => {
    assert.deepEqual(paths(`// see ../../web/src/a.ts and web/src/b.ts\n/* player/app/src/c.ts */`), []);
    assert.deepEqual(paths(`it("nothing imports from player/ here")`), []);
    assert.deepEqual(paths(`const R = join(url, "..", "..")`), []);
  });
  it("takes a folder written before a name made at run time, or joined alone to the root, as a whole", () => {
    assert.deepEqual(paths("readFileSync(`../../backend/src/${name}`)"), ["../../backend/src"]);
    assert.deepEqual(paths(`join(REPO, "schema")`), ["schema"]);
    assert.deepEqual(paths(`SCHEMA = Path(__file__).resolve().parents[2] / "schema"`, "x.py"), ["schema"]);
    assert.deepEqual(paths(`open(page, answers, "web")`), []);
  });
  it("keeps https:// and JSONC comments straight", () => {
    assert.deepEqual(paths(`const u = "https://x.test/web/src/a.ts"; // web/src/b.ts`), []);
    assert.deepEqual(paths(`{ // the app (player/app) imports\n "include": ["../model/src"] }`, "tsconfig.json"), ["../model/src"]);
  });
});

describe("the repository's packages", () => {
  const idx = index(repo);
  const uses = (name, target) => idx.get(name).has(target);
  it("lists the phone app's imports from other packages (AC1)", () => {
    for (const t of [
      "player/app/src/core/player-reducers.ts",
      "web/src/design/tokens.css",
      "web/src/room/dom.ts",
      "schema/generated/ts/class.d.ts",
      "schema/ts/",
    ]) {
      assert.ok(uses("mobile", t), `mobile uses ${t}`);
    }
  });
  it("lists the other packages' known uses too", () => {
    assert.ok(uses("backend", "schema/live/v1/routing.json"));
    assert.ok(uses("web-static", "player/app/src/core/clock/clock.ts"));
    assert.ok(uses("web-specs", "backend/src/player_backend/request_policy.py"));
    assert.ok(uses("player-app", "web/src/main.ts"));
    assert.ok(uses("scene-render", "web/src/design/tokens.css"));
    assert.ok(uses("android-follower", "player/scene/render/"));
  });
  it("runs the web unit tests for a backend file they read by a name made at run time", () => {
    // site-pairing-model.test.ts: new URL(`../../../backend/src/player_backend/${rel}`).
    for (const f of ["code_policy.py", "pairing_policy.py"]) {
      assert.ok(affected(repo, [`backend/src/player_backend/${f}`]).includes("web_static"), f);
    }
  });
  it("finds a package's use of a file it only reaches through another package's import", () => {
    // mobile imports player/app/src/renderer/room.ts, which imports web/src/main.ts, which imports web/src/room/...
    assert.ok(uses("mobile", "web/src/main.ts"));
  });
  it("finds nothing a package already owns", () => {
    for (const u of PACKAGES) for (const t of idx.get(u.name).keys()) assert.ok(!t.startsWith(u.root + "/"), `${u.name} lists its own ${t}`);
  });
  it("turns a package's flags on for every file it uses (AC2)", () => {
    for (const u of PACKAGES) {
      for (const t of idx.get(u.name).keys()) {
        const changed = t.endsWith("/") ? [t + "any-file.ts"] : [t];
        assert.equal(hits(idx.get(u.name), changed).length, 1, `${u.name} should notice ${t}`);
      }
    }
  });
  it("runs the phone app for a change to player-reducers.ts and to a web file it imports (AC2)", () => {
    for (const f of ["player/app/src/core/player-reducers.ts", "web/src/rider/core/join.ts", "schema/live/v1/routing.json"]) {
      assert.ok(affected(repo, [f]).includes("mobile"), f);
    }
  });
  it("runs nothing for a file nobody outside its package uses", () => {
    assert.deepEqual(affected(repo, ["backend/ci.sh"]), []);
    assert.deepEqual(affected(repo, ["docs/plan.md"]), []);
  });
});
