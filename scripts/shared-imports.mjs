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
// A package also needs what the files it uses use in turn, to the end of the chain: every relative import,
// re-export, dynamic import, require and new URL(..., import.meta.url), CSS @import and url(), and HTML src and
// href, resolved as a bundler would (missing extension, index files, ".js" meaning ".ts"). One that does not
// resolve counts as its nearest existing folder, as a whole. Other "../" path strings of the reached files count
// too, except in their tests (what a package builds and runs, not what the other package checks about itself).
// docs/ is left out on purpose: documentation alone runs no tests (owner, 2026-11-14, #435).
// A path that does not exist is dropped, with two exceptions: a path in the change itself (a deleted or renamed
// file that something still names must run what names it), and a relative path into another package's build
// output (../../scene/render/dist), which means "bundles that package".
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";

// The packages and the detect-changes.sh flags that run their jobs. A folder that is not listed has no job of
// its own (scripts/, docker/, docs/). `own` picks the files of the folder that belong to the package, all by default.
// `shares` names the manifest of a package that is known to use files of other packages: when that file exists
// and the scan finds no use at all, the scan is broken and everything runs.
export const PACKAGES = [
  { name: "backend", root: "backend", flags: ["backend"], shares: "backend/pyproject.toml" },
  { name: "schema", root: "schema", flags: ["schema"] },
  // The web job's static checks (lint, types, build, unit tests: `ci.sh static`) and the spec shards are two jobs
  // with their own flags, so a shared file that only the unit tests read does not run five spec shards.
  { name: "web-static", root: "web", own: (f) => !f.startsWith("web/test/spec/"), flags: ["web_static"], shares: "web/package.json" },
  { name: "web-specs", root: "web", own: (f) => f.startsWith("web/test/spec/"), flags: ["web"] },
  { name: "player-app", root: "player/app", flags: ["player"], shares: "player/app/package.json" },
  { name: "scene-model", root: "player/scene/model", flags: ["player"] },
  { name: "scene-render", root: "player/scene/render", flags: ["player", "scene_shots"], shares: "player/scene/render/package.json" },
  { name: "scene-spike", root: "player/scene/spike", flags: ["player"] },
  { name: "music-follower", root: "player/spikes/music-follower", flags: ["player"] },
  { name: "android-follower", root: "player/spikes/android-follower", flags: ["android"], shares: "player/spikes/android-follower/settings.gradle.kts" },
  { name: "mobile", root: "player/mobile", flags: ["mobile"], shares: "player/mobile/package.json" },
];

const TEXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|css|html|json|kt|kts|gradle|swift|pbxproj|py|toml|sh|yml|yaml|rb|properties)$|(^|\/)(Podfile|Dockerfile[^/]*|uv\.lock)$/;
const SKIP = /(^|\/)(package-lock\.json|node_modules|Podfile\.lock)(\/|$)|^docs\//;
const BUILD_OUTPUT = /(^|\/)(dist|build|out|node_modules|\.venv|\.gradle)(\/|$)/;
const TOP = "backend|schema|web|player|docs|docker|scripts";

const REL = /(?<![\w.\/-])((?:\.\.\/)+[\w@.\-\/]*)/g;
const DOTS = /["']\.\.["'](?:\s*[,\/]\s*["'][\w@.\-]+["'])*/g;
const ROOT = new RegExp(`(?<![\\w.\\/-])((?:${TOP})\\/[\\w@.\\-][\\w@.\\-\\/]*)`, "g");
const ANCHORED = new RegExp(`(?:\\b(?:REPO|ROOT|REPO_ROOT|repo|repoRoot)\\s*,|\\.parents\\[\\d+\\]\\s*/)\\s*["'](${TOP})["'](?=\\s*(?:[);]|$|,(?!\\s*["'])))`, "gm");
const SEGS = new RegExp(`["'](?:${TOP})["'](?:\\s*[,\\/]\\s*["'][\\w@.\\-]+["'])+`, "g");

const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\s*\(\s*|\bnew\s+URL\s*\(\s*)(["'`])(\.{1,2}(?:\/[^"'`$\n]*)?)/g;
const URL_META = /\bnew\s+URL\s*\(\s*(["'`])([^"'`$\n:]+)\1\s*,\s*import\.meta\.url/g;
const CSS_REF = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)|\burl\(\s*["']?([^"')]+?)["']?\s*\)/g;
const HTML_REF = /\b(?:src|href)\s*=\s*["']([^"']+)["']/g;

// Is `at` inside a '...' or "..." string that opened on its own line? A lint test's source given as a string
// ('import { x } from "../x.ts";') is data, not an import.
function quoted(text, at) {
  let quote = "";
  for (let i = text.lastIndexOf("\n", at) + 1; i < at; i++) {
    if (quote && text[i] === "\\") i++;
    else if (quote) quote = text[i] === quote ? "" : quote;
    else if (text[i] === "'" || text[i] === '"') quote = text[i];
  }
  return quote !== "";
}

// The paths a file loads: what a bundler would follow, resolved from the file's own folder. Read from the source
// as it is, comments and all, so that nothing a comment stripper gets wrong can hide one.
export function imports(file, text) {
  const found = [];
  if (CODE.test(file)) {
    for (const m of [...text.matchAll(IMPORT), ...text.matchAll(URL_META)]) if (!quoted(text, m.index)) found.push(m[2]);
  } else if (/\.(css|html)$/.test(file)) {
    for (const m of text.matchAll(CSS_REF)) found.push(m[1] ?? m[2]);
    if (file.endsWith(".html")) for (const m of text.matchAll(HTML_REF)) found.push(m[1]);
  }
  // An address of its own (https:, data:, "/x", "#x") is not a file of the repository.
  return [...new Set(found.map((s) => s.replace(/[?#].*$/, "")).filter((s) => s !== "" && !/^([a-z][\w+.-]*:|\/|\$|\{)/i.test(s)))];
}

const EXT = ["", ".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json", ".css"];
const INDEX = ["index.ts", "index.tsx", "index.d.ts", "index.js", "index.mjs"];
const AS_TS = { ".js": [".ts", ".tsx", ".d.ts"], ".mjs": [".mts", ".d.mts"], ".cjs": [".cts", ".d.cts"] };

// The files an import of the path `c` may mean, most exact first.
function candidates(c) {
  const js = /\.(js|mjs|cjs)$/.exec(c);
  return [...EXT.map((e) => c + e), ...(js ? AS_TS[js[0]].map((e) => c.slice(0, -js[0].length) + e) : []), ...INDEX.map((i) => posix.join(c, i))];
}

// Source without comments (strings are kept whole, so a "/*" inside one starts nothing): a "//" starts one only at
// the start of a line or after a space, so "https://" stays.
export function code(file, text) {
  if (/\.json$/.test(file) && !/(^|\/)tsconfig[^/]*\.json$/.test(file)) return text;
  if (/\.(py|sh|toml|ya?ml|rb|properties)$|(^|\/)(Podfile|Dockerfile[^/]*)$/.test(file)) return text.replace(/(^|\s)#.*$/gm, "$1");
  if (/\.html$/.test(file)) return text.replace(/<!--[\s\S]*?-->/g, "");
  return text.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm,
    (_, string, space) => string ?? space ?? "",
  );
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
    if (!cache.has(f)) {
      const text = TEXT.test(f) && !SKIP.test(f) ? readFileSync(resolve(repo, f), "utf8") : "";
      cache.set(f, { paths: tokens(code(f, text)), loads: imports(f, text) });
    }
    return cache.get(f);
  };

  // The nearest folder of a path that exists; "" for the repository root or a path outside it.
  const nearest = (c) => {
    let d = c;
    while (d !== "." && !dirs.has(d)) d = posix.dirname(d);
    return d === "." || c.startsWith("..") ? "" : d;
  };
  // A relative path into a build output means the package that makes it.
  const built = (c) => {
    if (!BUILD_OUTPUT.test(c)) return "";
    const parent = c.split("/").filter((_, i, a) => !BUILD_OUTPUT.test(a.slice(0, i + 1).join("/"))).join("/");
    // Only a package's own folder or one inside it: "player/dist" from a guess must not mean all of player/.
    return dirs.has(parent) && PACKAGES.some((u) => inside(parent, u.root)) ? parent : "";
  };
  const skipped = (c) => c.startsWith("..") || c === "." || SKIP.test(c);

  // What one import of a file loads: a file, a whole folder ("x/", forced when it is only the nearest folder of a
  // path that does not resolve), or nothing outside the repository.
  const load = (f, spec) => {
    const c = posix.join(posix.dirname(f), spec).replace(/\/$/, "");
    const anchor = /^\.{1,2}(\/\.\.)*\/?$/.test(spec);
    const all = candidates(c);
    const hit = all.find((x) => fileSet.has(x) || gone.has(x));
    // A type checker reads the declaration beside a ".js" file, too.
    const beside = /\.(js|mjs|cjs)$/.test(hit ?? "") ? AS_TS[posix.extname(hit)].map((e) => hit.slice(0, -posix.extname(hit).length) + e) : [];
    if (hit) return [hit, ...beside.filter((x) => fileSet.has(x) || gone.has(x))].filter((x) => !skipped(x)).map((t) => ({ t }));
    if (anchor && !spec.endsWith("/")) return [];
    if (skipped(c)) {
      const parent = built(c);
      return parent ? [{ t: parent + "/" }] : [];
    }
    if (dirs.has(c) || goneDirs.has(c)) return anchor ? [] : [{ t: c + "/" }];
    const d = built(c) || nearest(c);
    return d ? [{ t: d + "/", forced: true }] : [];
  };

  // The paths one file names. `direct` is a file of the package itself: all its paths count. Of another file, its
  // imports count, and its other "../" strings unless it is a test. A test that is merely inside a used folder
  // (`byFolder`) is not followed at all: the package does not load it.
  const uses = (f, direct, byFolder) => {
    const test = !direct && /(^|\/)(test|tests)\/|\.test\./.test(f);
    if (test && byFolder) return [];
    const own = owner(f);
    const bases = [];
    for (let d = posix.dirname(f); ; d = posix.dirname(d)) {
      bases.push(d);
      if (d === "." || (own && d === own.root)) break;
    }
    const { paths, loads } = read(f);
    const found = loads.flatMap((spec) => load(f, spec));
    if (test) return found;
    for (const t of paths) {
      if (!direct && !t.rel) continue;
      for (const c of t.rel ? bases.map((b) => posix.join(b, t.p)) : [posix.normalize(t.p)]) {
        const parent = t.rel ? built(c) : "";
        if (skipped(c)) {
          if (parent) found.push({ t: parent + "/" });
          continue;
        }
        if (fileSet.has(c) || gone.has(c)) found.push({ t: c });
        else if (dirs.has(c) || goneDirs.has(c)) found.push({ t: c + "/" });
        else if (parent) found.push({ t: parent + "/" });
      }
    }
    return found;
  };

  const result = new Map();
  for (const u of PACKAGES) {
    const targets = new Map();
    const queue = under(u.root).filter(u.own ?? (() => true)).map((f) => ({ f, via: f, direct: true, byFolder: false }));
    // file -> was it reached only as part of a folder? A later import of it reads it again, as loaded.
    const done = new Map(queue.map((q) => [q.f, false]));
    while (queue.length) {
      const { f, via, direct, byFolder } = queue.shift();
      for (const { t, forced } of uses(f, direct, byFolder)) {
        const bare = t.replace(/\/$/, "");
        const sibling = inside(bare, u.root) && !t.endsWith("/") && !(u.own ?? (() => true))(bare);
        // Inside the package, or a folder that holds it (a bare ".."): not a use.
        if (!sibling && (inside(bare, u.root) || (!forced && t.endsWith("/") && inside(u.root, bare)))) continue;
        // A file of the same folder that is another package's (web's test/lib for the spec shards): not a use,
        // but what it uses is, so it is read as the package's own.
        if (!sibling && !targets.has(t)) targets.set(t, via);
        for (const g of t.endsWith("/") ? under(bare) : [t]) {
          const byFolder = t.endsWith("/");
          if (fileSet.has(g) && (!done.has(g) || (done.get(g) && !byFolder))) {
            done.set(g, byFolder);
            queue.push({ f: g, via: f, direct: sibling, byFolder });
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

// The detect-changes.sh flags a change turns on through what packages share. Throws when the scan is evidently
// broken: nothing found for a package that is known to use other packages' files.
export function affected(repo, changed) {
  const idx = index(repo, changed);
  const flags = new Set();
  for (const u of PACKAGES) {
    const targets = idx.get(u.name);
    if (targets.size === 0 && u.shares && existsSync(resolve(repo, u.shares))) throw new Error(`no shared file found for ${u.name}`);
    if (hits(targets, changed).length > 0) for (const f of u.flags) flags.add(f);
  }
  return [...flags];
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  if (process.argv[2] === "--affected") {
    const changed = readFileSync(0, "utf8").split("\n").filter(Boolean);
    // The prefix tells detect-changes.sh that the scan ran to the end: without it, everything runs.
    console.log(["shared:", ...affected(repo, changed)].join(" "));
  } else {
    const idx = index(repo);
    for (const u of PACKAGES) {
      for (const [t, via] of [...idx.get(u.name)].sort((a, b) => a[0].localeCompare(b[0]))) {
        console.log([u.name, u.flags.join(","), t, via].join("\t"));
      }
    }
  }
}
