#!/usr/bin/env node
// Finds, from the source, every file a package uses from outside its own folder (issue #1166), so that
// scripts/detect-changes.sh can run a package's CI jobs when one of those files changes.
//
//   node scripts/shared-imports.mjs                  the list: <package> <flags> <target> <via>, tab separated
//   git diff --name-only ... | node scripts/shared-imports.mjs --affected
//                                                    the detect-changes.sh flags that the changed paths turn on
//
// What counts as a use (a path that exists in the repository, found without running anything):
//   - a relative path string with "../": imports, config files (tsconfig, package.json "file:" dependencies,
//     pyproject.toml, uv.lock, Gradle, Podfile, Xcode), tests that open a file. It is tried against the file's
//     folder and each folder above it up to the package root, because Gradle and Node tests run from there;
//   - a path from the repository root, as one string ("web/src/x.ts") or as segments (join(REPO, "web", "src"),
//     Path(...) / "schema" / "live").
//   - one top-level folder joined to the repository root (join(REPO, "schema"), parents[2] / "schema").
// ".." alone is an anchor (join(import.meta.url, "..", "..")), not a path. Comments and prose do not count.
//
// Limit: nothing is run, so a path put together at run time is seen only as far as it is written out. The folder
// before "${name}" counts as a whole (more jobs, not fewer). A path built only from variables, or a folder name
// held in a variable and joined to the root elsewhere, is NOT seen: write the folder out where the file is read,
// or add a path rule to detect-changes.sh.
// A package also needs what the files it uses use in turn: of those files only the relative imports of source
// files count, not their tests (what a package builds and runs, not what the other package checks about itself).
// docs/ is left out on purpose: documentation alone runs no tests (owner, 2026-11-14, #435).
// A path that does not exist is dropped, with two exceptions: a path in the change itself (a deleted or renamed
// file that something still names must run what names it), and a relative path into another package's build
// output (../../scene/render/dist), which means "bundles that package".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";

// The packages and the detect-changes.sh flags that run their jobs. A folder that is not listed has no job of
// its own (scripts/, docker/, docs/). `own` picks the files of the folder that belong to the package, all by default.
export const PACKAGES = [
  { name: "backend", root: "backend", flags: ["backend"] },
  { name: "schema", root: "schema", flags: ["schema"] },
  // The web job's static checks (lint, types, build, unit tests: `ci.sh static`) and the spec shards are two jobs
  // with their own flags, so a shared file that only the unit tests read does not run five spec shards.
  { name: "web-static", root: "web", own: (f) => !f.startsWith("web/test/spec/"), flags: ["web_static"] },
  { name: "web-specs", root: "web", own: (f) => f.startsWith("web/test/spec/"), flags: ["web"] },
  { name: "player-app", root: "player/app", flags: ["player"] },
  { name: "scene-model", root: "player/scene/model", flags: ["player"] },
  { name: "scene-render", root: "player/scene/render", flags: ["player", "scene_shots"] },
  { name: "scene-spike", root: "player/scene/spike", flags: ["player"] },
  { name: "music-follower", root: "player/spikes/music-follower", flags: ["player"] },
  { name: "android-follower", root: "player/spikes/android-follower", flags: ["android"] },
  { name: "mobile", root: "player/mobile", flags: ["mobile"] },
];

const TEXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|json|kt|kts|gradle|swift|pbxproj|py|toml|sh|yml|yaml|rb|properties)$|(^|\/)(Podfile|Dockerfile[^/]*|uv\.lock)$/;
const SKIP = /(^|\/)(package-lock\.json|node_modules|Podfile\.lock)(\/|$)|^docs\//;
const BUILD_OUTPUT = /(^|\/)(dist|build|out|node_modules|\.venv|\.gradle)(\/|$)/;
const TOP = "backend|schema|web|player|docs|docker|scripts";

const REL = /(?<![\w.\/-])((?:\.\.\/)+[\w@.\-\/]*)/g;
const DOTS = /["']\.\.["'](?:\s*[,\/]\s*["'][\w@.\-]+["'])*/g;
const ROOT = new RegExp(`(?<![\\w.\\/-])((?:${TOP})\\/[\\w@.\\-][\\w@.\\-\\/]*)`, "g");
const ANCHORED = new RegExp(`(?:\\b(?:REPO|ROOT|REPO_ROOT|repo|repoRoot)\\s*,|\\.parents\\[\\d+\\]\\s*/)\\s*["'](${TOP})["'](?=\\s*(?:[);]|$|,(?!\\s*["'])))`, "gm");
const SEGS = new RegExp(`["'](?:${TOP})["'](?:\\s*[,\\/]\\s*["'][\\w@.\\-]+["'])+`, "g");

// Source without comments: a "//" starts one only at the start of a line or after a space, so "https://" stays.
export function code(file, text) {
  if (/\.json$/.test(file) && !/(^|\/)tsconfig[^/]*\.json$/.test(file)) return text;
  if (/\.(py|sh|toml|ya?ml|rb|properties)$|(^|\/)(Podfile|Dockerfile[^/]*)$/.test(file)) return text.replace(/(^|\s)#.*$/gm, "$1");
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

export function tokens(text) {
  const out = [];
  const trim = (s) => s.replace(/[.,:\/]+$/, "");
  const joined = (s) => [...s.matchAll(/["']([^"']+)["']/g)].map((x) => x[1]).join("/");
  for (const m of text.matchAll(REL)) out.push({ rel: true, p: trim(m[1]) });
  for (const m of text.matchAll(DOTS)) out.push({ rel: true, p: joined(m[0]) });
  for (const m of text.matchAll(ROOT)) out.push({ rel: false, p: trim(m[1]) });
  for (const m of text.matchAll(ANCHORED)) out.push({ rel: false, p: m[1] });
  for (const m of text.matchAll(SEGS)) out.push({ rel: false, p: joined(m[0]) });
  return out.filter((t) => !/^(\.\.\/?)+$/.test(t.p));
}

const inside = (p, root) => p === root || p.startsWith(root + "/");

// The files each package uses from outside its folder: Map name -> Map target -> via. A target ending in "/" is a
// folder.
export function index(repo, changed = []) {
  const files = execFileSync("git", ["-C", repo, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
    .split("\0")
    .filter(Boolean);
  const fileSet = new Set(files);
  const dirs = new Set();
  for (const f of files) for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) dirs.add(d);
  const gone = new Set(changed.filter((c) => !fileSet.has(c)));
  const goneDirs = new Set();
  for (const c of gone) for (let d = posix.dirname(c); d !== "."; d = posix.dirname(d)) if (!dirs.has(d)) goneDirs.add(d);
  const under = (dir) => files.filter((f) => f.startsWith(dir + "/"));
  const owner = (f) => PACKAGES.filter((u) => inside(f, u.root)).sort((a, b) => b.root.length - a.root.length)[0];
  const cache = new Map();
  const read = (f) => {
    if (!cache.has(f)) cache.set(f, TEXT.test(f) && !SKIP.test(f) ? tokens(code(f, readFileSync(resolve(repo, f), "utf8"))) : []);
    return cache.get(f);
  };

  // The paths one file names. `direct` is a file of the package itself; otherwise only the relative imports of
  // non-test source count.
  const uses = (f, direct) => {
    if (!direct && /(^|\/)(test|tests)\/|\.test\./.test(f)) return [];
    const own = owner(f);
    const bases = [];
    for (let d = posix.dirname(f); ; d = posix.dirname(d)) {
      bases.push(d);
      if (d === "." || (own && d === own.root)) break;
    }
    const found = [];
    for (const t of read(f)) {
      if (!direct && !t.rel) continue;
      for (const c of t.rel ? bases.map((b) => posix.join(b, t.p)) : [posix.normalize(t.p)]) {
        if (c.startsWith("..") || c === "." || SKIP.test(c)) continue;
        if (fileSet.has(c) || gone.has(c)) found.push(c);
        else if (dirs.has(c) || goneDirs.has(c)) found.push(c + "/");
        else if (t.rel && BUILD_OUTPUT.test(c)) {
          const parent = c.split("/").filter((_, i, a) => !BUILD_OUTPUT.test(a.slice(0, i + 1).join("/"))).join("/");
          if (dirs.has(parent)) found.push(parent + "/");
        }
      }
    }
    return found;
  };

  const result = new Map();
  for (const u of PACKAGES) {
    const targets = new Map();
    const queue = under(u.root).filter(u.own ?? (() => true)).map((f) => ({ f, via: f, direct: true }));
    const done = new Set(queue.map((q) => q.f));
    while (queue.length) {
      const { f, via, direct } = queue.shift();
      for (const t of uses(f, direct)) {
        const bare = t.replace(/\/$/, "");
        const sibling = inside(bare, u.root) && !t.endsWith("/") && !(u.own ?? (() => true))(bare);
        // Inside the package, or a folder that holds it (a bare ".."): not a use.
        if (!sibling && (inside(bare, u.root) || (t.endsWith("/") && inside(u.root, bare)))) continue;
        // A file of the same folder that is another package's (web's test/lib for the spec shards): not a use,
        // but what it uses is, so it is read as the package's own.
        if (!sibling && !targets.has(t)) targets.set(t, via);
        for (const g of t.endsWith("/") ? under(bare) : [t]) {
          if (!done.has(g) && fileSet.has(g)) {
            done.add(g);
            queue.push({ f: g, via: f, direct: sibling });
          }
        }
      }
    }
    result.set(u.name, targets);
  }
  return result;
}

// The changed paths a package uses: a folder target takes any file under it.
export function hits(targets, changed) {
  const t = [...targets.keys()];
  return changed.filter((c) => t.some((x) => (x.endsWith("/") ? c.startsWith(x) : c === x)));
}

// The detect-changes.sh flags a change turns on through what packages share.
export function affected(repo, changed) {
  const idx = index(repo, changed);
  const flags = new Set();
  for (const u of PACKAGES) if (hits(idx.get(u.name), changed).length > 0) for (const f of u.flags) flags.add(f);
  return [...flags];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  if (process.argv[2] === "--affected") {
    const changed = readFileSync(0, "utf8").split("\n").filter(Boolean);
    console.log(affected(repo, changed).join(" "));
  } else {
    const idx = index(repo);
    for (const u of PACKAGES) {
      for (const [t, via] of [...idx.get(u.name)].sort((a, b) => a[0].localeCompare(b[0]))) {
        console.log([u.name, u.flags.join(","), t, via].join("\t"));
      }
    }
  }
}
