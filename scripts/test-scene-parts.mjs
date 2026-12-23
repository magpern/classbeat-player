// Tests the parts of the `scene-shots` job (#1246): scripts/scene-parts.mjs, and what ci.yml does with the parts,
// with the job's run steps on a fake npm and node. No network, no browser.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { STAGES } from "../player/scene/render/tools/shot-stages.ts";
import { checkScripts, PARTS, partStages, SHOTS_SCRIPT, verify } from "./scene-parts.mjs";
import { scriptFlags } from "./workflow-scripts.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOW = readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8").replace(/\r/g, "");
const NAMES = Object.keys(PARTS);
const TOTAL = String(NAMES.length);

describe("the parts and the scene's stages", () => {
  it("have every stage in exactly one part", () => {
    verify(STAGES, PARTS);
    assert.deepEqual(Object.values(PARTS).flat().sort(), [...STAGES].sort());
  });
  it("fail on a missing, unknown or repeated stage, and on an empty part", () => {
    assert.throws(() => verify([...STAGES, "new-stage"], PARTS), /new-stage is in 0 parts/);
    assert.throws(() => verify(STAGES.filter((s) => s !== "flash"), PARTS), /"flash", which is no stage/);
    assert.throws(() => verify(STAGES, { ...PARTS, flash: ["flash", "steady"] }), /steady is in 2 parts/);
    assert.throws(() => verify(STAGES, { ...PARTS, flash: ["flash", "flash"] }), /flash is in 2 parts/);
    assert.throws(() => verify(STAGES, { ...PARTS, extra: [] }), /extra has no stage/);
  });
  it("keep the stages that write the pictures and the frame log in the part `pictures`", () => {
    for (const stage of ["pictures", "frame-log"]) assert.ok(PARTS.pictures.includes(stage), stage);
  });
  it("fail an unknown part and a matrix with another number of jobs", () => {
    assert.throws(() => partStages("shared-1", TOTAL), /no part called/);
    assert.throws(() => partStages("constructor", TOTAL), /no part called/);
    for (const total of ["4", "6", "", undefined]) assert.throws(() => partStages("flash", total), /would not run/);
  });
  it("fail a test:shots that would not hand the names to tools/shots.ts, or has a hook", () => {
    checkScripts({ "test:shots": SHOTS_SCRIPT });
    for (const scripts of [{}, { "test:shots": `${SHOTS_SCRIPT} && npm run more` }, { "test:shots": SHOTS_SCRIPT, "pretest:shots": "true" }, { "test:shots": SHOTS_SCRIPT, "posttest:shots": "true" }]) {
      assert.throws(() => checkScripts(scripts), /changed/, JSON.stringify(scripts));
    }
  });
});

// The text of one job of ci.yml.
const job = (name) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  (?:#|[\\w-]+:\\n))`).exec(WORKFLOW)[1];
// The script of a step's `run: |`, as the runner would get it.
const runOf = (text, step) => new RegExp(`- name: ${step}\\n[\\s\\S]*?\\n {8}run: \\|\\n((?: {10}.*\\n)+)`).exec(`${text}\n`)[1].replace(/^ {10}/gm, "");

const bin = mkdtempSync(join(tmpdir(), "scene-parts-"));
after(() => rmSync(bin, { recursive: true, force: true }));

// The fakes log each command and fail the one whose line is FAIL_ON. The fake `npm run test:shots` runs the scene's
// own script with the names appended, as npm does, so its build and its shot run are commands too.
const SCENE_SCRIPTS = JSON.parse(readFileSync(join(REPO, "player/scene/render/package.json"), "utf8")).scripts;
const logged = (line) => `line="${line}"; echo "$line" >>"$LOG"; [ "$line" != "\${FAIL_ON-}" ]`;
const FAKE_NPM = `#!/bin/sh
${logged("npm $*")} || exit 1
if [ "$1 $2" = "run test:shots" ]; then shift 3; exec sh -c "$SHOTS $*"; fi
`;
const FAKE_NODE = `#!/bin/sh
case "$1" in --import) ${logged("node $*")} ;; *) exec "${process.execPath}" "$@" ;; esac
`;

describe("ci.yml", { skip: process.platform === "win32" }, () => {
  const shots = job("scene-shots");
  // Every run step of the job, in its order and working directory; like the runner, it stops at the first that fails.
  const runs = [...`${shots}\n`.matchAll(/^(?: {6}- | {8})run: (?:\|\n((?: {10}.*\n)+)|(.+)\n)/gm)].map(([, block, line]) => block?.replace(/^ {10}/gm, "") ?? line);
  const runJob = (part, total, failOn = "") => {
    const log = join(bin, "log");
    writeFileSync(log, "");
    for (const [name, text] of [["npm", FAKE_NPM], ["node", FAKE_NODE]]) {
      writeFileSync(join(bin, name), text);
      chmodSync(join(bin, name), 0o755);
    }
    const env = { ...process.env, LOG: log, PART: part, JOB_TOTAL: total, FAIL_ON: failOn, SHOTS: SCENE_SCRIPTS["test:shots"], PATH: bin + delimiter + process.env.PATH };
    let status = 0;
    let output = "";
    for (const script of runs) {
      const out = spawnSync("bash", ["-e", "-c", script], { cwd: join(REPO, "player/scene/render"), env, encoding: "utf8" });
      status = out.status;
      output += out.stdout + out.stderr;
      if (status !== 0) break;
    }
    return { status, output, ran: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  };

  it("runs exactly the parts that scene-parts.mjs names, each to the end", () => {
    assert.deepEqual(/\n        part: \[(.*)\]\n/.exec(shots)[1].split(", "), NAMES);
    assert.match(shots, /fail-fast: false/);
    assert.doesNotMatch(shots, /continue-on-error|exclude:|include:/);
    assert.match(shots, /PART: \$\{\{ matrix\.part \}\}\n\s+JOB_TOTAL: \$\{\{ strategy\.job-total \}\}\n/);
  });
  it("skips the job only when the scene shots may be skipped, and no step but by failure", () => {
    assert.deepEqual(shots.match(/^\s+if:.*$/gm).map((line) => line.trim()), ["if: needs.changes.outputs.scene_shots == 'true'", "if: always()"]);
  });
  it("runs each part's own stages, and every stage once over the parts together", () => {
    const ran = NAMES.flatMap((part) => {
      const r = runJob(part, TOTAL);
      assert.equal(r.status, 0, r.output);
      const names = PARTS[part].join(" ");
      assert.deepEqual(r.ran, ["npm ci", `npm run test:shots -- ${names}`, "npm run build", `node --import tsx tools/shots.ts ${names}`]);
      return names.split(" ");
    });
    assert.deepEqual(ran.sort(), [...STAGES].sort());
  });
  // The commands are those a green run of the part really ran, so a new one is covered with no list here.
  it("fails the job when any one command of a part fails, and runs none after it", () => {
    for (const part of NAMES) {
      const green = runJob(part, TOTAL);
      assert.equal(green.status, 0, green.output);
      green.ran.forEach((command, i) => {
        const r = runJob(part, TOTAL, command);
        assert.notEqual(r.status, 0, `${part}, ${command}: ${r.output}`);
        assert.deepEqual(r.ran, green.ran.slice(0, i + 1), `${part}, ${command}`);
      });
    }
  });
  it("runs no shots when the part is not known or the matrix is another size", () => {
    for (const [part, total] of [["other", TOTAL], ["", TOTAL], ["flash", "4"]]) {
      const r = runJob(part, total);
      assert.equal(r.status, 1, r.output);
      assert.deepEqual(r.ran, ["npm ci"]);
    }
  });
  it("names each part's artifact after it, and fails only the part that writes pictures when there are none", () => {
    assert.match(shots, /\n          name: scene-screenshots-\$\{\{ matrix\.part \}\}\n/);
    assert.match(shots, /\n          if-no-files-found: \$\{\{ matrix\.part == 'pictures' && 'error' \|\| 'ignore' \}\}\n/);
  });
  it("fails the gate when the shots had to run and any part did not succeed", () => {
    const gate = runOf(WORKFLOW, "Fail if the scene shots did not run when the scene changed");
    assert.match(job("ci"), /needs: \[[^\]]*\bscene-shots\b/);
    assert.match(WORKFLOW, /SHOTS: \$\{\{ needs\.scene-shots\.result \}\}\n/);
    const status = (SHOTS_CHANGED, SHOTS) => spawnSync("bash", ["-e", "-c", gate], { env: { ...process.env, SHOTS_CHANGED, SHOTS } }).status;
    for (const result of ["skipped", "failure", "cancelled", ""]) assert.equal(status("true", result), 1, result);
    assert.equal(status("true", "success"), 0);
    assert.equal(status("false", "skipped"), 0);
  });
  it("runs the job for a change to the script that names the parts", () => {
    assert.ok(scriptFlags(REPO, ["scripts/scene-parts.mjs"]).includes("scene_shots"));
  });
});
