// Tests scripts/shared-imports.mjs (issue #1166): what counts as a use, and that the real repository's
// packages are found to use what they are known to use. No network; reads the working tree only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PACKAGES, affected, hits, index } from "./shared-imports.mjs";
import { code, imports, tokens } from "./source-paths.mjs";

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

// A small repository made of the given files.
function made(files) {
  const dir = mkdtempSync(join(tmpdir(), "shared-imports-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync("git", ["init", "-q", dir]);
  return dir;
}

describe("the chain of imports", () => {
  const dir = made({
    "player/mobile/src/main.ts": `import "../../app/src/a.ts";\nimport { x } from "../../app/test/helper.ts";`,
    "player/mobile/src/style.ts": `import "../../../web/src/room.css";`,
    "player/mobile/src/page.ts": `const u = new URL("../../../web/src/page.html", import.meta.url);`,
    "player/app/src/a.ts": `export * from "./b";\nimport("./folder");\nimport y from "./c.js";\nimport "./gone/missing";`,
    "player/app/src/b.ts": `import type { T } from "./b2.ts";`,
    "player/app/src/b2.ts": "export type T = 1;",
    "player/app/src/c.ts": "export default 1;",
    "player/app/src/folder/index.ts": `require("./d.ts");`,
    "player/app/src/folder/d.ts": "",
    "player/app/src/gone/other.ts": "",
    "player/app/test/helper.ts": `import "./helper2.ts";`,
    "player/app/test/helper2.ts": "",
    "web/src/room.css": `@import "./intro.css";\n@import url(score.css);\n.a { background: url("../fonts/f.woff2"); }`,
    "web/src/intro.css": "",
    "web/src/score.css": "",
    "web/fonts/f.woff2": "",
    "web/src/page.html": `<link href="./page.css"><script src="boot.js"></script><a href="https://x.test/y">y</a>`,
    "web/src/page.css": "",
    "web/src/boot.js": "",
    "player/scene/render/package.json": "{}",
    "player/spikes/android-follower/app/build.gradle.kts": `val dist = rootProject.file("../../scene/render/dist")`,
  });
  const idx = index(dir);
  rmSync(dir, { recursive: true, force: true });
  it("follows ./ imports, re-exports, dynamic imports and require to the end, through folders and .js", () => {
    for (const f of ["a", "b", "b2", "c", "folder/index", "folder/d"]) assert.ok(idx.get("mobile").has(`player/app/src/${f}.ts`), f);
  });
  it("follows the imports of a test helper the package imports", () => {
    assert.ok(idx.get("mobile").has("player/app/test/helper2.ts"));
  });
  it("counts a relative import that does not resolve as its nearest folder", () => {
    assert.ok(idx.get("mobile").has("player/app/src/gone/"));
  });
  it("follows CSS @import and url(), HTML src and href, and new URL", () => {
    for (const f of ["src/room.css", "src/intro.css", "src/score.css", "fonts/f.woff2", "src/page.html", "src/page.css", "src/boot.js"]) {
      assert.ok(idx.get("mobile").has(`web/${f}`), f);
    }
  });
  it("counts a relative path into a build output as the package that makes it", () => {
    assert.ok(idx.get("android-follower").has("player/scene/render/"));
  });
});

describe("an import written inside a string", () => {
  it("is data for a lint test, not an import", () => {
    assert.deepEqual(imports("x.ts", `lint('import { x } from "../../nowhere/x.ts";'); await import("./real.ts");`), ["./real.ts"]);
    assert.deepEqual(imports("x.ts", String.raw`const a = "it's"; lint("import { x } from './nowhere.ts';", 'import \'./no.ts\'');`), []);
  });
  it("does not hide a real import after a quote that stands alone (#1194)", () => {
    for (const before of [
      `/"/.test(a);`,
      `/'/.test(a);`,
      `/["']/.test(a);`,
      `if (/[/"]/.test(a))`,
      `a.replace(/\\"/g, "x");`,
      `/* don't */`,
      `/* a " */`,
      "const t = `it's`;",
      `const t = "it's";`,
      `const n = a / b; /'/.test(n);`,
      `return /"/.test(a) ? "yes" : 'no';`,
    ]) {
      for (const real of [`await import("./real.ts");`, `await import('./real.ts');`]) {
        // What follows the import has quotes too, so that the lone one finds a partner behind it.
        for (const after of ["", ` f("z", 'z');`]) assert.deepEqual(imports("x.ts", before + real + after), ["./real.ts"], before + real + after);
      }
    }
  });
});

describe("a scan that finds nothing", () => {
  it("fails for a package that is known to use shared files", () => {
    const dir = made({ "player/mobile/package.json": "{}" });
    assert.throws(() => affected(dir, ["web/src/a.ts"]), /no shared file found for mobile/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("a shared guard", () => {
  // The flags of every package whose tests run under each guard (issue #1345). A path under player/ turns "player" on by
  // itself (detect-changes.sh), so it is left out here.
  const all = ["web_static", "web", "mobile"];
  const guards = {
    "player/app/test/offline-browser.ts": [...all, "scene_shots"],
    "player/app/test/machine-hosts.ts": [...all, "scene_shots"],
    "player/app/test/unit/netguard.ts": all,
    "player/app/test/unit/netguard-preload.ts": all,
  };
  it("runs the tests of every package that uses it", () => {
    for (const [guard, flags] of Object.entries(guards)) {
      const on = affected(repo, [guard]);
      assert.deepEqual(flags.filter((f) => !on.includes(f)), [], guard);
    }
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
  it("runs the phone app, or the scene shots, for a file deep in a chain of same-folder imports", () => {
    for (const f of ["player/app/src/core/link/follower.ts", "web/src/room/adapter.ts"]) assert.ok(affected(repo, [f]).includes("mobile"), f);
    for (const flag of ["scene_shots", "android"]) assert.ok(affected(repo, ["web/src/room/room-intro.css"]).includes(flag), flag);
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
