// CI installs exact versions of uv and Python, and checks uv's archive (#1194). No network; reads the workflows.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const github = join(dirname(fileURLToPath(import.meta.url)), "..", ".github");
const workflows = readdirSync(join(github, "workflows")).map((f) => [f, readFileSync(join(github, "workflows", f), "utf8").replace(/\r/g, "")]);
const ci = workflows.find(([f]) => f === "ci.yml")[1];
const steps = workflows.flatMap(([f, text]) =>
  text.split(/^ {6}- /m).filter((s) => /^\s*uses: astral-sh\/setup-uv@/m.test(s)).map((s) => [f, s]),
);

it("names one exact uv version", () => {
  const lines = readFileSync(join(github, "uv", "requirements.txt"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^uv==\d+\.\d+\.\d+$/);
});
it("names one exact Python version and one checksum", () => {
  assert.equal([...ci.matchAll(/^ {2}PYTHON_VERSION: "\d+\.\d+\.\d+"$/gm)].length, 1);
  assert.equal([...ci.matchAll(/^ {2}UV_SHA256: [0-9a-f]{64}$/gm)].length, 1);
  assert.equal([...ci.matchAll(/PYTHON_VERSION:|UV_SHA256:/g)].length, 2);
});
it("gives them to every setup-uv step", () => {
  assert.equal(steps.length, 2);
  for (const [f, step] of steps) {
    const inputs = [...step.matchAll(/^ {10}([\w-]+): (.*)$/gm)].map((m) => `${m[1]}: ${m[2]}`);
    for (const line of ["version-file: .github/uv/requirements.txt", "checksum: ${{ env.UV_SHA256 }}", "python-version: ${{ env.PYTHON_VERSION }}"]) {
      assert.ok(inputs.includes(line), `${f}: ${line}`);
    }
    assert.ok(!inputs.some((l) => l.startsWith("version:")), `${f}: a version of its own would win over the file`);
  }
});
