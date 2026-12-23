#!/usr/bin/env node
// The parts the `scene-shots` CI job runs in (#1246): the matrix in .github/workflows/ci.yml names them, and each
// builds the demo once and runs its own stages of the scene's tools/shots.ts. The stages themselves come from the
// scene's code, so a new one that is in no part fails every part.
//   scene-parts.mjs stages <part> <job-total>  prints the part's stages; fails unless every stage is in exactly one
//                                              part, the matrix has as many jobs as there are parts, and the
//                                              scene's test:shots still passes the names on to tools/shots.ts
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STAGES } from "../player/scene/render/tools/shot-stages.ts";

// Balanced on GitHub's runners (times from #1237). Only `pictures` writes the pictures and the browser frame log
// (the stages `pictures` and `frame-log`): the workflow fails its upload when there are none.
export const PARTS = {
  pictures: ["pictures", "frame-log", "shared-1-decay"],
  flash: ["flash"],
  steady: ["steady"],
  "shared-1-cut": ["shared-1-cut"],
  "shared-1-sway-sweep": ["shared-1-sway", "shared-1-sweep"],
};
// The names are appended to this command, so it has to end with the script that reads them.
export const SHOTS_SCRIPT = "npm run build && node --import tsx tools/shots.ts";
const PACKAGE = new URL("../player/scene/render/package.json", import.meta.url);

// Every stage in exactly one part, nothing else in a part, and no part empty (no name would run every stage).
export function verify(stages, parts) {
  const times = new Map(stages.map((stage) => [stage, 0]));
  for (const [part, list] of Object.entries(parts)) {
    if (list.length === 0) throw new Error(`the part ${part} has no stage`);
    for (const stage of list) {
      if (!times.has(stage)) throw new Error(`the part ${part} names "${stage}", which is no stage of the scene`);
      times.set(stage, times.get(stage) + 1);
    }
  }
  const wrong = [...times].filter(([, n]) => n !== 1).map(([stage, n]) => `the stage ${stage} is in ${n} parts`);
  if (wrong.length) throw new Error(wrong.join("; "));
}

export function checkScripts(scripts) {
  const hooks = ["pretest:shots", "posttest:shots"].filter((name) => name in scripts);
  if (scripts["test:shots"] !== SHOTS_SCRIPT || hooks.length) {
    throw new Error("the scene's test:shots or its hooks changed; update SHOTS_SCRIPT here and check that the stage names still reach tools/shots.ts");
  }
}

export function partStages(part, jobTotal) {
  const names = Object.keys(PARTS);
  if (!Object.hasOwn(PARTS, part)) throw new Error(`no part called "${part}": the parts are ${names.join(", ")}`);
  if (jobTotal !== String(names.length)) throw new Error(`the matrix runs ${jobTotal || "an unknown number of"} jobs for ${names.length} parts, so a part would not run`);
  verify(STAGES, PARTS);
  return PARTS[part];
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [command, part, jobTotal] = process.argv.slice(2);
    if (command !== "stages") throw new Error("usage: scene-parts.mjs stages <part> <job-total>");
    checkScripts(JSON.parse(readFileSync(PACKAGE, "utf8")).scripts);
    console.log(partStages(part, jobTotal).join(" "));
  } catch (error) {
    console.error(`scene-parts: ${error.message}`);
    process.exit(1);
  }
}
