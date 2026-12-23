// The stages of the scene run (tools/shot-stages.ts, #1234): every check of a whole run is in exactly one stage, a run without a name does
// them all in the same order, and an unknown name fails. The checks are recording fakes: no browser.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SHARED_GATES, STAGES, chosenStages, stepsOf } from "../tools/shot-stages.ts";
import type { Checks } from "../tools/shot-stages.ts";
import { RENDER_DIR } from "../tools/tokens-file.ts";

// What a whole run does, in its order, with what each call is given. A check that is added, taken out or moved is a change here too.
const WHOLE_RUN = [
  "trapSelfTest", "screenshots", "zoneShots", "worstCase", "pageStylesheet", "joinQuality", "lightMeasurement", "beamFloor",
  "flashGate", "steadyLight", "unmaskedText", "reducedMotion",
  "frameLog &budget=off frame-log-browser", "frameLog  frame-log-browser-budget-on",
  "shared sway decay cut sweep",
];

async function run(names: readonly string[]): Promise<string[]> {
  const calls: string[] = [];
  const note = (call: string) => async () => { calls.push(call); };
  const checks: Checks = {
    trapSelfTest: note("trapSelfTest"), screenshots: note("screenshots"), zoneShots: note("zoneShots"), worstCase: note("worstCase"),
    pageStylesheet: note("pageStylesheet"), joinQuality: note("joinQuality"), lightMeasurement: note("lightMeasurement"), beamFloor: note("beamFloor"),
    flashGate: note("flashGate"), steadyLight: note("steadyLight"), unmaskedText: note("unmaskedText"), reducedMotion: note("reducedMotion"),
    frameLog: (query, name) => note(`frameLog ${query} ${name}`)(),
    shared: (gates) => note(`shared ${gates.join(" ")}`)(),
  };
  for (const step of stepsOf(checks, names)) await step.run();
  return calls;
}
/** The calls with the shared-1 step written as one call per gate, so that stages run apart compare with stages run together. */
const perGate = (calls: readonly string[]) => calls.flatMap((c) => (c.startsWith("shared ") ? c.split(" ").slice(1).map((g) => `shared ${g}`) : [c]));

test("without a stage name the run does every check once, in the order it had", async () => {
  assert.deepEqual(await run([]), WHOLE_RUN);
});

test("every check is in exactly one stage: the stages run one by one do what the whole run does, nothing twice", async () => {
  const each = await Promise.all(STAGES.map((s) => run([s])));
  for (const [i, calls] of each.entries()) assert.ok(calls.length > 0, `${STAGES[i]} runs nothing`);
  assert.deepEqual(each.flatMap(perGate), perGate(WHOLE_RUN));
});

test("named stages run in the run's order, and the shared-1 gates chosen are counted together", async () => {
  assert.deepEqual(await run(["shared-1-sweep", "steady", "shared-1-sway"]), ["steadyLight", "shared sway sweep"]);
  assert.deepEqual(await run([...STAGES].reverse()), WHOLE_RUN);
});

test("an unknown or repeated stage name fails", () => {
  for (const bad of ["shared-1", "Flash", "", "shared-1-bursts"]) assert.throws(() => chosenStages(["flash", bad]), /unknown stage/, bad);
  assert.throws(() => chosenStages(["flash", "flash"]), /named twice/);
});

test("tools/shots.ts fails on an unknown stage before Chrome is launched", () => {
  const out = spawnSync(process.execPath, ["--import", "tsx", join("tools", "shots.ts"), "no-such-stage"], { cwd: RENDER_DIR, encoding: "utf8", env: { ...process.env, CHROME_PATH: join(RENDER_DIR, "no-chrome-here") } });
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /unknown stage "no-such-stage"/);
});

test("tools/shots.ts wires each check to its own function, and the shared-1 gates are the ones reportShared plays", () => {
  const shots = readFileSync(join(RENDER_DIR, "tools", "shots.ts"), "utf8");
  for (const [check, fn] of [
    ["trapSelfTest", "trapSelfTest"], ["screenshots", "screenshots"], ["zoneShots", "zoneShots"], ["worstCase", "worstCase"],
    ["pageStylesheet", "pageStylesheetDoesNotReachTheCue"], ["joinQuality", "joinStepsTheQuality"], ["lightMeasurement", "lightMeasurement"],
    ["beamFloor", "beamFloor"], ["flashGate", "reportS6"], ["steadyLight", "reportSteady"], ["unmaskedText", "unmaskedTextIsCaught"],
    ["reducedMotion", "reducedMotion"], ["frameLog", "browserFrameLog"], ["shared", "reportShared"],
  ]) assert.match(shots, new RegExp(`^  ${check}: \\([^)]*\\) => ${fn}\\(`, "m"), `${check} calls ${fn}`);
  const gates = [...readFileSync(join(RENDER_DIR, "tools", "shared-shots.ts"), "utf8").matchAll(/await played\("([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(gates, [...SHARED_GATES]);
});
