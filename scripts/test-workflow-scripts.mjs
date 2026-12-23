// Tests scripts/workflow-scripts.mjs (#1194): which scripts a job runs, and that a change to one turns the job on,
// on a made repository and on this one. No network; reads the working tree only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { affected } from "./shared-imports.mjs";
import { CI, jobs, named, reached, scriptFlags } from "./workflow-scripts.mjs";

const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();

describe("a made repository", () => {
  const files = {
    [CI]: `name: ci
jobs:
  # scripts/comment.sh is only talked about here
  always:
    runs-on: x
    steps:
      - run: bash scripts/always.sh
  one:
    needs: changes
    if: needs.changes.outputs.red == 'true' || needs.changes.outputs.blue == 'true'
    steps:
      - run: bash ../../scripts/one.sh .
      - uses: some/action
        with:
          version-file: .github/tool/version.txt
  two: # the second
    if: >-
      always() &&
      needs.changes.outputs.green == 'true'
    steps:
      - run: |
          bash "$GITHUB_WORKSPACE/scripts/two.sh"
          bash scripts/gone.sh
          bash scripts/many/run-$NAME.sh
`,
    "scripts/always.sh": "",
    "scripts/comment.sh": "",
    "scripts/one.sh": `# not scripts/unused.sh\nbash "$here/deep.sh"\n`,
    "scripts/deep.sh": `. "\${here}/lib.sh"\nnode scripts/tool.mjs`,
    "scripts/lib.sh": "",
    "scripts/tool.mjs": `import "./part.mjs";`,
    "scripts/part.mjs": `const dir = "scripts/data";`,
    "scripts/data/a.json": "",
    "scripts/two.sh": `bash "$here/one-of-$1.sh"; cat "$dir/$x"`,
    "scripts/unused.sh": "",
    "scripts/many/run-a.sh": "",
    ".github/tool/version.txt": "",
    "docker/x.sh": "",
  };
  const dir = mkdtempSync(join(tmpdir(), "workflow-scripts-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync("git", ["init", "-q", dir]);
  const flags = (...changed) => scriptFlags(dir, changed);
  it("finds a script by its path, through ../ and variables, and what it uses to the end", () => {
    for (const f of ["one", "deep", "lib"]) assert.deepEqual(flags(`scripts/${f}.sh`), ["red", "green"], f);
    for (const f of ["scripts/tool.mjs", "scripts/part.mjs", "scripts/data/a.json"]) assert.deepEqual(flags(f), ["red", "green"], f);
    assert.deepEqual(flags("scripts/two.sh"), ["green"]);
    assert.deepEqual(flags(".github/tool/version.txt"), ["red"]);
  });
  it("counts a name made at run time as every file it may be", () => {
    assert.deepEqual(flags("scripts/many/run-a.sh"), ["green"]);
    assert.deepEqual([...named('bash "$here/one-of-$1.sh"', "scripts", ["scripts/a.sh", "docker/x.sh"])], ["scripts/a.sh"]);
    assert.deepEqual([...named('cat "$dir/$x" "$x"', "scripts", ["scripts/a.sh"])], []);
  });
  it("takes a deleted script that a job still names", () => {
    assert.deepEqual(flags("scripts/gone.sh"), ["green"]);
  });
  it("takes no comment, and nothing for a script no flagged job uses", () => {
    const { text } = jobs(files[CI]).get("one");
    const used = reached(text, Object.keys(files), (f) => files[f]);
    assert.ok(!used.has("scripts/unused.sh") && !used.has("scripts/comment.sh") && !used.has("scripts/always.sh"));
    assert.deepEqual(flags("docker/x.sh", "web/scripts/one.sh"), []);
  });
  it("refuses a workflow it cannot read, instead of finding nothing", () => {
    assert.throws(() => jobs("name: ci\n"), /no job found/);
    const job = (key) => `jobs:\n  a:\n    ${key}\n    steps: []\n`;
    for (const key of [
      "if: needs.changes.outputs['red'] == 'true'",
      'if: ${{ needs["changes"].outputs.red == \'true\' }}',
      "if: needs.changes.outputs.red != 'false'",
      "if: needs.changes.outputs.red",
      "if: Needs.Changes.Outputs.red == 'true'",
      "if: needs.changes.outputs.red == 'true' || needs.changes.outputs['blue'] == 'true'",
      "if: contains(needs.*.outputs.red, 'true')",
      "if: contains(toJSON(needs), 'red')",
      "if: >-\n      always() &&\n      needs.changes.outputs['red'] == 'true'",
      "\"if\": needs.changes.outputs.red == 'true'",
    ]) {
      assert.throws(() => jobs(job(key)), /cannot read (the condition|a key) of the job/, key);
    }
    assert.equal(jobs(job("if: needs.other.outputs.x == 'true' && needs.changes.outputs.red == 'true'")).get("a").flag, "red");
    assert.equal(jobs(job("if: always() && needs.other.result == 'success'")).get("a").flag, "");
    assert.throws(() => jobs("jobs:\n  ? odd\n  : x\n"), /cannot read the job/);
    writeFileSync(join(dir, CI), "1234\n");
    assert.throws(() => flags("scripts/one.sh"), /no job found/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("this repository", () => {
  const files = execFileSync("git", ["-C", repo, "ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const read = (f) => readFileSync(join(repo, f), "utf8");
  const ci = jobs(read(CI));
  const uses = (job) => reached(ci.get(job).text, files, read);
  it("finds the scripts the jobs are known to run (AC9)", () => {
    for (const [job, script] of [
      ["mobile", "gradle-resolve-deps.sh"],
      ["mobile", "check-apk-manifest.sh"],
      ["android", "ci-resolve-deps.init.gradle"],
      ["android", "watched-run.sh"],
      ["node-packages", "list-node-packages.sh"],
      ["node-packages", "fetch-electron.sh"],
      ["desktop-app", "package-desktop.sh"],
      ["ios", "check-ios-shots-fresh.sh"],
    ]) {
      assert.ok(uses(job).has(`scripts/${script}`), `${job} runs ${script}`);
    }
    for (const job of ["schema", "backend"]) assert.ok(uses(job).has(".github/uv/requirements.txt"), job);
  });
  it("turns each job on for every script it runs, through detect-changes.sh's own call", () => {
    for (const [name, { flag }] of ci) {
      if (flag) for (const f of uses(name)) assert.ok(affected(repo, [f]).includes(flag), `${f} runs ${name}`);
    }
  });
  it("runs no such job for a script that none of them runs", () => {
    assert.deepEqual(affected(repo, ["scripts/worktree.sh"]), []);
    assert.deepEqual(affected(repo, ["scripts/check-pr-title.sh"]), []);
  });
  it("knows when each job runs: by its own flag, or always", () => {
    const outputs = new Set([...read("scripts/detect-changes.sh").matchAll(/^\s*(?:flag (\w+) |.*echo "(\w+)=true")/gm)].map((m) => m[1] ?? m[2]));
    for (const [name, { flag, needs, condition }] of ci) {
      if (flag) assert.ok(outputs.has(flag), `${name}: detect-changes.sh writes ${flag}`);
      // A job with no flag of its own must not wait for one that has: it would be skipped with it.
      else assert.ok(/always\(\)/.test(condition) || needs.every((n) => n === "changes"), `${name} has no flag and needs ${needs}`);
    }
  });
  it("has no script in a step that a second flag can leave out", () => {
    // The job's first flag is the one turned on. A step with a condition on another flag would still be skipped.
    for (const [name, { flag, text }] of ci) {
      for (const step of flag ? text.split(/^ {6}- /m).slice(1) : []) {
        if (/\bneeds\b/i.test(step)) assert.equal(reached(step, files, read).size, 0, `${name}: ${step.split("\n")[0]}`);
      }
    }
  });
  it("lists every script of the release workflow in its own paths", () => {
    // GitHub reads this list before anything runs, so it cannot be made from the workflow; this check is what holds it.
    const text = read(".github/workflows/release-player.yml");
    const paths = [...text.split(/^permissions:/m)[0].matchAll(/^ {6}- (\S+)$/gm)].map((m) => m[1]);
    for (const [name, job] of jobs(text)) {
      for (const f of reached(job.text, files, read)) {
        assert.ok(paths.some((p) => (p.endsWith("/**") ? f.startsWith(p.slice(0, -2)) : f === p)), `${name} runs ${f}: add it to on.pull_request.paths`);
      }
    }
  });
});
