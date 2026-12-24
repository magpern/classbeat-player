// Tests the parts of the `node-packages` job (#1210): scripts/node-parts.mjs, run-node-packages.sh with a part on
// made-up packages with a fake npm, node and xvfb-run, and what ci.yml does with the parts. No network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { check, PARTS, partFiles, SHOT_PARTS, shotFiles, split, verify, WEIGHTS } from "./node-parts.mjs";
import { scriptFlags } from "./workflow-scripts.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(HERE, "..");
const WORKFLOW = readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8").replace(/\r/g, "");
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const temp = () => (dirs.push(mkdtempSync(join(tmpdir(), "parts-"))), dirs.at(-1));
const put = (root, path, text) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));

describe("the shot files of this repository", () => {
  it("are each in exactly one shot part", () => {
    const all = readdirSync(join(REPO, "player/app/test/shots")).filter((n) => n.endsWith(".test.ts")).map((n) => `test/shots/${n}`);
    const parts = SHOT_PARTS.flatMap((part) => partFiles(REPO, part));
    assert.deepEqual([...parts].sort(), all.sort());
    assert.equal(new Set(parts).size, parts.length);
  });
});

describe("split", () => {
  const files = ["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts", "e.test.ts"];
  it("puts every file in one part, whatever the weights say", () => {
    for (const weights of [{}, WEIGHTS, { "a.test.ts": 1e9 }, { "a.test.ts": -5, "b.test.ts": NaN, "c.test.ts": "7", "d.test.ts": 0 }, { "gone.test.ts": 50 }]) {
      const parts = split(files, weights);
      assert.equal(parts.length, 2);
      assert.deepEqual(parts.flat().sort(), files);
      verify(files, parts);
    }
  });
  it("balances by weight, and gives the same parts for the files in any order", () => {
    const weights = { "a.test.ts": 100, "b.test.ts": 60, "c.test.ts": 50 };
    assert.deepEqual(split(["a.test.ts", "b.test.ts", "c.test.ts"], weights), [["a.test.ts"], ["b.test.ts", "c.test.ts"]]);
    assert.deepEqual(split([...files].reverse()), split(files));
  });
  it("takes a name that every object has for a file with no weight", () => {
    assert.deepEqual(split(["constructor", "toString"]).flat().sort(), ["constructor", "toString"]);
  });
});

describe("verify", () => {
  const files = ["a", "b"];
  it("fails a file in no part, in two, one that is no file, and an empty part", () => {
    assert.throws(() => verify(files, [["a"], []]), /b is in 0 parts/);
    assert.throws(() => verify(files, [["a"], ["a", "b"]]), /a is in 2 parts/);
    assert.throws(() => verify(files, [["a", "a"], ["b"]]), /a is in 2 parts/);
    assert.throws(() => verify(files, [["a"], ["b", "x"]]), /x is in a part but is not a shot file/);
    assert.throws(() => verify(files, [["a", "b"], []]), /no file/);
  });
});

describe("check and shot file names", () => {
  it("fails an unknown part and a matrix with another number of jobs", () => {
    for (const part of PARTS) check(part, String(PARTS.length));
    assert.throws(() => check("shots-3of3", "3"), /no part called/);
    for (const total of ["2", "4", "", undefined]) assert.throws(() => check("rest", total), /would not run/);
  });
  it("fails a name that a command line would read as something else", () => {
    const root = temp();
    put(root, "player/app/test/shots/a b.test.ts", "");
    assert.throws(() => shotFiles(root), /may hold only/);
  });
});

// A repository with player/app as it is (its real ci.sh and package scripts), and another package.
const appPackage = JSON.parse(readFileSync(join(REPO, "player/app/package.json"), "utf8"));
const APP_SCRIPTS = appPackage.scripts;
const APP_CI = readFileSync(join(REPO, "player/app/ci.sh"), "utf8");
const SHOTS = ["one.test.ts", "two.test.ts", "three.test.ts", "four.test.ts"];

function repo({ scripts = APP_SCRIPTS, ci = APP_CI, app = true } = {}) {
  const root = temp();
  if (app) {
    put(root, "player/app/package.json", JSON.stringify({ scripts, devDependencies: { electron: "1" } }));
    put(root, "player/app/package-lock.json", "{}");
    put(root, "player/app/ci.sh", ci);
    for (const name of SHOTS) put(root, `player/app/test/shots/${name}`, "");
  }
  put(root, "player/other/package.json", '{"name":"other"}');
  put(root, "player/other/package-lock.json", "{}");
  // The fakes log what would run. `node` itself stays real for what the script asks of it.
  const bin = join(root, "bin");
  const fake = (name, body) => (put(root, `bin/${name}`, `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
  // A fake fails the one command whose line in the log is FAIL_ON.
  const logged = (line) => `line="${line}"; echo "$line" >>"$LOG"; [ "$line" != "\${FAIL_ON-}" ]`;
  fake("npm", logged('$(basename "$PWD"): npm $*'));
  fake("xvfb-run", 'shift; exec "$@"');
  fake("node", `case "$1" in --import) ${logged('$(basename "$PWD"): node $*')} ;; *) exec "${process.execPath}" "$@" ;; esac`);
  return root;
}

function run(root, ...args) {
  return runFailing("", root, ...args);
}

function runFailing(failOn, root, ...args) {
  const log = join(root, "log");
  writeFileSync(log, "");
  const env = { ...process.env, LOG: log, FAIL_ON: failOn, PATH: join(root, "bin") + delimiter + process.env.PATH };
  const out = spawnSync("bash", [join(HERE, "run-node-packages.sh"), root, "test", ...args], { env, encoding: "utf8" });
  return { status: out.status, output: out.stdout + out.stderr, ran: readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

describe("run-node-packages.sh in parts", { skip: process.platform === "win32" }, () => {
  const total = String(PARTS.length);
  it("runs every step of the app and every other package once, over the parts together", () => {
    const root = repo();
    const runs = PARTS.map((part) => run(root, part, total));
    for (const r of runs) assert.equal(r.status, 0, r.output);
    const [rest, ...shots] = runs.map((r) => r.ran);
    // ci.sh's steps, without the shots; the other package whole.
    assert.deepEqual(rest, ["app: npm run lint", "app: npm run typecheck", "app: npm run test:unit", "app: npm run test:e2e", "other: npm test"]);
    const files = [];
    for (const ran of shots) {
      assert.equal(ran[0], "app: npm run build");
      assert.equal(ran.length, 2);
      const command = /^app: node --import tsx --import \.\/test\/unit\/netguard-preload\.ts --test --test-concurrency=1 (.+)$/.exec(ran[1]);
      assert.ok(command, ran[1]);
      files.push(...command[1].split(" "));
    }
    assert.deepEqual(files.sort(), SHOTS.map((n) => `test/shots/${n}`).sort());
  });
  it("without a part runs every package's own test, as before", () => {
    assert.deepEqual(run(repo()).ran, ["app: npm test", "other: npm test"]);
  });
  // The commands are those a green run of the part really ran, so a new one is covered with no list here.
  for (const part of PARTS) {
    it(`fails the part ${part} when any one of its commands fails`, () => {
      const root = repo();
      const green = run(root, part, total);
      assert.equal(green.status, 0, green.output);
      assert.ok(green.ran.length > 0);
      for (const command of green.ran) {
        const r = runFailing(command, root, part, total);
        assert.ok(r.ran.includes(command), `${command}: not reached`);
        assert.equal(r.status, 1, `${command}: ${r.output}`);
        assert.match(r.output, new RegExp(`FAILED: player/${command.split(":")[0]}`), command);
      }
    });
  }
  const changed = {
    "another test script": { scripts: { ...APP_SCRIPTS, test: "bash ci.sh && npm run more" } },
    "another test:shots": { scripts: { ...APP_SCRIPTS, "test:shots": `${APP_SCRIPTS["test:shots"]} "test/more/*.test.ts"` } },
    "a hook before the shots": { scripts: { ...APP_SCRIPTS, "pretest:shots": "true" } },
    "a step more in ci.sh": { ci: `${APP_CI}npm run more\n` },
  };
  for (const [what, options] of Object.entries(changed)) {
    it(`fails every part on ${what}`, () => {
      const root = repo(options);
      for (const part of PARTS) {
        const r = run(root, part, total);
        assert.equal(r.status, 1, `${part}: ${r.output}`);
        assert.match(r.output, /changed; update APP_TEST/);
        assert.ok(!r.ran.some((line) => line.startsWith("app:")), "nothing of the app runs half");
      }
    });
  }
  it("fails a shot part with no app, and a part with no shot file", () => {
    const none = run(repo({ app: false }), SHOT_PARTS[0], total);
    assert.equal(none.status, 1);
    assert.match(none.output, /there is no player\/app package/);
    const root = repo();
    SHOTS.slice(1).forEach((name) => rmSync(join(root, "player/app/test/shots", name)));
    assert.equal(run(root, SHOT_PARTS[1], total).status, 1);
  });
  it("fails an unknown part, and a matrix that runs another number of jobs, before any test", () => {
    for (const args of [["shots-3of3", total], ["rest", "2"], ["rest"]]) {
      const r = run(repo(), ...args);
      assert.equal(r.status, 1, r.output);
      assert.deepEqual(r.ran, []);
    }
  });
});

// The text of one job of ci.yml.
const job = (name) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  (?:#|[\\w-]+:\\n))`).exec(WORKFLOW)[1];

describe("ci.yml", () => {
  const packages = job("node-packages");
  it("runs exactly the parts that node-parts.mjs names, each to the end", () => {
    assert.deepEqual(/\n        part: \[(.*)\]\n/.exec(packages)[1].split(", "), PARTS);
    assert.match(packages, /fail-fast: false/);
    assert.match(packages, /PART: \$\{\{ matrix\.part \}\}\n\s+JOB_TOTAL: \$\{\{ strategy\.job-total \}\}\n\s+run: bash scripts\/run-node-packages\.sh \. test "\$PART" "\$JOB_TOTAL"\n/);
    assert.doesNotMatch(packages, /continue-on-error|exclude:|include:/);
  });
  it("names each part's screenshots after the part", () => {
    assert.match(packages, /name: class-list-screenshots-\$\{\{ matrix\.part \}\}\n/);
  });
  it("fails the gate when the job had to run and did not succeed", () => {
    const step = /- name: Fail if the Node packages did not run when they had to\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n)+)/.exec(WORKFLOW);
    assert.ok(step);
    assert.match(job("ci"), /needs: \[[^\]]*\bnode-packages\b/);
    const gate = (PLAYER_CHANGED, SPEC_CHANGED, PACKAGES) => spawnSync("bash", ["-e", "-c", step[1].replace(/^ {10}/gm, "")], { env: { ...process.env, PLAYER_CHANGED, SPEC_CHANGED, PACKAGES } }).status;
    for (const result of ["skipped", "failure", "cancelled", ""]) {
      assert.equal(gate("true", "false", result), 1, result);
      assert.equal(gate("false", "true", result), 1, result);
    }
    assert.equal(gate("true", "true", "success"), 0);
    assert.equal(gate("false", "false", "skipped"), 0);
  });
  it("runs the job for a change to the script that names the parts", () => {
    assert.ok(scriptFlags(REPO, ["scripts/node-parts.mjs"]).includes("player"));
  });
});
