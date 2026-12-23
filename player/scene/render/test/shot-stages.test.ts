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

function fakes(calls: string[]): Checks {
  const note = (call: string) => async () => { calls.push(call); };
  return {
    trapSelfTest: note("trapSelfTest"), screenshots: note("screenshots"), zoneShots: note("zoneShots"), worstCase: note("worstCase"),
    pageStylesheet: note("pageStylesheet"), joinQuality: note("joinQuality"), lightMeasurement: note("lightMeasurement"), beamFloor: note("beamFloor"),
    flashGate: note("flashGate"), steadyLight: note("steadyLight"), unmaskedText: note("unmaskedText"), reducedMotion: note("reducedMotion"),
    frameLog: (query, name) => note(`frameLog ${query} ${name}`)(),
    shared: (gates) => note(`shared ${gates.join(" ")}`)(),
  };
}
async function run(names: readonly string[]): Promise<string[]> {
  const calls: string[] = [];
  for (const step of stepsOf(fakes(calls), names)) await step.run();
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

// What tools/shots.ts hands to the stages, line for line: each check, the function it calls and every argument.
const WIRING = [
  "trapSelfTest: () => trapSelfTest(browser),",
  "screenshots: () => screenshots(browser),",
  "zoneShots: () => zoneShots(opener, SHOTS),",
  "worstCase: () => worstCase(opener, SHOTS),",
  "pageStylesheet: () => pageStylesheetDoesNotReachTheCue(opener),",
  "joinQuality: () => joinStepsTheQuality(browser),",
  "lightMeasurement: () => lightMeasurement(opener),",
  "beamFloor: () => beamFloor(opener),",
  "flashGate: () => reportS6(opener, ARTIFACTS),",
  "steadyLight: () => reportSteady(opener, ARTIFACTS),",
  "unmaskedText: () => unmaskedTextIsCaught(opener),",
  "reducedMotion: () => reducedMotion(opener, SHOTS),",
  "frameLog: (query, name) => browserFrameLog(browser, query, name),",
  "shared: (gates) => reportShared(opener, ARTIFACTS, gates),",
];

test("tools/shots.ts wires each check to its own function with its arguments", () => {
  const shots = readFileSync(join(RENDER_DIR, "tools", "shots.ts"), "utf8");
  const block = /stepsOf\(\{\r?\n([\s\S]*?)\r?\n\}, names\);/.exec(shots);
  assert.ok(block, "the checks handed to stepsOf were not found");
  assert.deepEqual(block[1]!.split("\n").map((line) => line.trim()), WIRING);
});

test("a whole run calls every check that tools/shots.ts wires", async () => {
  const wired = WIRING.map((line) => line.slice(0, line.indexOf(":"))).sort();
  assert.deepEqual(Object.keys(fakes([])).sort(), wired, "the fakes are the checks tools/shots.ts wires");
  const called = new Set((await run([])).map((call) => call.split(" ")[0]!));
  assert.deepEqual([...called].sort(), wired, "a check that no stage calls never runs");
});

test("the shared-1 gates named by the stages are the ones reportShared plays", () => {
  const gates = [...readFileSync(join(RENDER_DIR, "tools", "shared-shots.ts"), "utf8").matchAll(/await played\("([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(gates, [...SHARED_GATES]);
});
