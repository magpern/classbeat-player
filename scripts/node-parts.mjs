#!/usr/bin/env node
// The parts the `node-packages` CI job runs in (#1210): the matrix in .github/workflows/ci.yml names them.
//   rest                    every Node package under player/; of player/app everything but its browser shots
//   shots-1of2, shots-2of2  player/app's browser shots, its test/shots/*.test.ts files split between them
// scripts/run-node-packages.sh runs a part. The files are found, never listed: a new one is in a part at once.
//   node-parts.mjs check <part> <job-total>  fails unless the part exists and the matrix has as many jobs as parts
//   node-parts.mjs shots <root> <part>       the shot files of a shot part, relative to player/app
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SHOT_PARTS = ["shots-1of2", "shots-2of2"];
export const PARTS = ["rest", ...SHOT_PARTS];
export const SHOTS_DIR = "player/app/test/shots";

// Seconds each file took on GitHub's runners (the mean of three runs, 2026-12-23). Only for balance: a file that
// is not here, or has a wrong or old number, still runs, in one part. Files under 10 s need no entry.
export const WEIGHTS = {
  "room-mix-scene.test.ts": 173,
  "screenshots.test.ts": 82,
  "room-band.test.ts": 66,
  "updates.test.ts": 57,
  "room-scene-text.test.ts": 50,
  "room-join.test.ts": 46,
  "room-band-s6-gate.test.ts": 34,
  "sensors-panel.test.ts": 29,
  "room-band-behaviour.test.ts": 29,
  "sync-still.test.ts": 23,
  "live-panel.test.ts": 18,
  "room-remote-live.test.ts": 17,
  "room-mix-line.test.ts": 14,
  "riders-panel.test.ts": 12,
  "behaviour.test.ts": 12,
};
const DEFAULT_WEIGHT = 8;

const weightOf = (weights, file) => (Object.hasOwn(weights, file) && Number.isFinite(weights[file]) && weights[file] > 0 ? weights[file] : DEFAULT_WEIGHT);

// Heaviest first, each to the lightest part so far. The same files give the same parts on every runner.
export function split(files, weights = WEIGHTS, count = SHOT_PARTS.length) {
  const parts = Array.from({ length: count }, () => ({ load: 0, files: [] }));
  const order = [...files].sort((a, b) => weightOf(weights, b) - weightOf(weights, a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const file of order) {
    const lightest = parts.reduce((best, part) => (part.load < best.load ? part : best));
    lightest.files.push(file);
    lightest.load += weightOf(weights, file);
  }
  return parts.map((part) => part.files.sort());
}

// Every file in exactly one part, and no part empty (`node --test` with no file would look for tests elsewhere).
export function verify(files, parts) {
  const times = new Map(files.map((file) => [file, 0]));
  for (const file of parts.flat()) {
    if (!times.has(file)) throw new Error(`${file} is in a part but is not a shot file`);
    times.set(file, times.get(file) + 1);
  }
  const wrong = [...times].filter(([, n]) => n !== 1).map(([file, n]) => `${file} is in ${n} parts`);
  if (wrong.length) throw new Error(wrong.join("; "));
  if (parts.some((part) => part.length === 0)) throw new Error("a shot part has no file");
}

export function shotFiles(root) {
  const files = readdirSync(join(root, SHOTS_DIR)).filter((name) => name.endsWith(".test.ts"));
  // The names go into a shell command line.
  const odd = files.filter((name) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name));
  if (odd.length) throw new Error(`a shot file's name may hold only letters, digits, ".", "_" and "-": ${odd.join(", ")}`);
  return files.sort();
}

export function partFiles(root, part) {
  const index = SHOT_PARTS.indexOf(part);
  if (index < 0) throw new Error(`no shot part called "${part}"`);
  const files = shotFiles(root);
  const parts = split(files);
  verify(files, parts);
  return parts[index].map((name) => `test/shots/${name}`);
}

export function check(part, jobTotal) {
  if (!PARTS.includes(part)) throw new Error(`no part called "${part}": the parts are ${PARTS.join(", ")}`);
  if (jobTotal !== String(PARTS.length)) throw new Error(`the matrix runs ${jobTotal || "an unknown number of"} jobs for ${PARTS.length} parts, so a part would not run`);
}

function main([command, a, b]) {
  if (command === "check") check(a, b);
  else if (command === "shots") console.log(partFiles(a, b).join("\n"));
  else throw new Error("usage: node-parts.mjs check <part> <job-total> | shots <root> <part>");
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`node-parts: ${error.message}`);
    process.exit(1);
  }
}
