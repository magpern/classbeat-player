// Tests the shards of the `web-specs` job (issues #435, #1377): that ci.yml runs a job for each shard of
// web/ci.sh and keeps its pictures, that `ci` needs them, and that `bash ci.sh check` fails on a spec file
// that no job would run, on a copy of web/ci.sh with made-up spec files. No network, no browser.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8").replace(/\r/g, "");
const WORKFLOW = read(".github/workflows/ci.yml");
const SHARDS = Number(/^SHARDS=(\d+)$/m.exec(read("web/ci.sh"))[1]);
const NUMBERS = Array.from({ length: SHARDS }, (_, i) => i + 1);

// The text of one job of ci.yml.
const job = (name) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  (?:#|[\\w-]+:\\n))`).exec(WORKFLOW)[1];

describe("ci.yml and the shards of web/ci.sh", () => {
  const specs = job("web-specs");
  it("runs one job for each shard", () => {
    const matrix = /^ {8}shard: \[([\d, ]+)\]$/m.exec(specs)[1].split(",").map(Number);
    assert.deepEqual(matrix, NUMBERS);
    assert.match(specs, new RegExp(`shard \\$\\{\\{ matrix\\.shard \\}\\} of ${SHARDS}\\n`));
    assert.match(specs, /run: bash ci\.sh shard \$\{\{ matrix\.shard \}\}\n/);
  });
  it("keeps the pictures of each shard under its own name", () => {
    assert.match(specs, /name: room-screenshots-shard-\$\{\{ matrix\.shard \}\}\n\s+path: web\/screenshots\/\n\s+if-no-files-found: error\n/);
  });
  it("has `ci` need every shard", () => {
    const ci = job("ci");
    assert.match(ci, /needs: \[[^\]]*\bweb-specs\b[^\]]*\]/);
    assert.match(ci, /WEB_SPECS: \$\{\{ needs\.web-specs\.result \}\}/);
    assert.match(ci, /"\$WEB_SPECS" != "success"/);
  });
  it("leaves no shard without a spec file", () => {
    const used = new Set(read("web/spec-shards.txt").split("\n").filter((l) => /^\d/.test(l)).map((l) => Number(l.split(" ")[0])));
    assert.deepEqual([...used].sort((a, b) => a - b), NUMBERS);
  });
});

describe("bash ci.sh check", () => {
  const dir = mkdtempSync(join(tmpdir(), "web-shards-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "test/spec"), { recursive: true });
  copyFileSync(join(REPO, "web/ci.sh"), join(dir, "ci.sh"));
  for (const name of ["a", "b"]) writeFileSync(join(dir, `test/spec/${name}.test.ts`), "");
  const check = (...lines) => {
    writeFileSync(join(dir, "spec-shards.txt"), `${lines.join("\n")}\n`);
    return spawnSync("bash", ["ci.sh", "check"], { cwd: dir, encoding: "utf8" });
  };
  const fails = (message, ...lines) => {
    const run = check(...lines);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, message);
  };

  it("passes when each spec file is in one shard", () => {
    const run = check("1 a.test.ts", `${SHARDS} b.test.ts`);
    assert.equal(run.status, 0, run.stderr);
  });
  it("fails a spec file that is in no shard", () => {
    fails(/b\.test\.ts is in no shard/, "1 a.test.ts");
  });
  it("fails a spec file listed twice", () => {
    fails(/a\.test\.ts is in more than one shard/, "1 a.test.ts", "2 a.test.ts", "1 b.test.ts");
  });
  it("fails a shard that no job runs", () => {
    for (const shard of ["0", String(SHARDS + 1), "01", "x"]) fails(/bad shard/, "1 a.test.ts", `${shard} b.test.ts`);
  });
  it("fails a name that is no spec file, and a split without its '*'", () => {
    fails(/c\.test\.ts is not a spec file/, "1 a.test.ts", "1 b.test.ts", "1 c.test.ts");
    fails(/a\.test\.ts is split wrongly/, "1 a.test.ts -x$", "2 a.test.ts -y$", "1 b.test.ts");
  });
});
