#!/usr/bin/env node
// Finds, from the workflow files, the scripts each CI job runs (#1194), so that a change to a script turns on the
// jobs that run it. There is no list to keep. Used by scripts/shared-imports.mjs, and so by detect-changes.sh.
//
//   node scripts/workflow-scripts.mjs        the list: <workflow> <job> <flag> <file>, tab separated
//
// A job uses a file of scripts/, docker/ or .github/ (workflows apart) when its text names it, and what that file
// names in turn, to the end of the chain: by its path from the repository root ("../../scripts/x.sh" too), or, in a
// script, by its place beside the script ("$here/x.sh", "./x.mjs"). A folder counts as all of its files, and so does
// a name made at run time (scripts/$name.sh, scripts/*.sh). Whole-line comments do not count.
//
// The flag is the first `needs.changes.outputs.<flag> == 'true'` in the job's `if:`. A job whose `if:` names no output
// of `changes` always runs. One that names it in any other way is an error, so that everything runs.
//
// Limit: nothing is run. A script reached only after `cd scripts`, or by a name held in a variable, is not seen.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FOLDERS = /^(scripts|docker|\.github)\//;
const WORKFLOWS = ".github/workflows/";
export const CI = `${WORKFLOWS}ci.yml`;

const FLAG = /\bneeds\.changes\.outputs\.(\w+) == 'true'/g;
const OTHER = /\bneeds\.(?!changes\b)[\w-]+\.(?:result\b|outputs\.\w)/gi;

const uncommented = (text) => text.replace(/\r/g, "").replace(/^[ \t]*(#|\/\/).*$/gm, "");

// The jobs of a workflow: name -> { flag, needs, text }. Reads the layout every workflow here has: job names two
// spaces in, their keys four. No job at all is an error, so a workflow this cannot read is never taken as empty.
export function jobs(workflow) {
  const text = uncommented(workflow);
  const at = /^jobs:\s*$/m.exec(text);
  const body = at ? text.slice(at.index + at[0].length).split(/^(?=\S)/m)[0] : "";
  const found = new Map();
  for (const part of body.split(/^(?= {2}\S)/m).slice(1)) {
    const name = /^ {2}["']?([\w-]+)["']?:\s*(#.*)?$/m.exec(part);
    if (!name || name.index !== 0) throw new Error(`cannot read the job at: ${part.split("\n")[0]}`);
    const key = (k) => new RegExp(`^ {4}${k}:(.*(?:\\n(?: {5,}.*|[ \\t]*(?=\\n)))*)`, "m").exec(part)?.[1] ?? "";
    const odd = part.split("\n").slice(1).find((l) => /^ {4}\S/.test(l) && !/^ {4}[\w-]+:(\s|$)/.test(l));
    if (odd) throw new Error(`cannot read a key of the job ${name[1]}: ${odd.trim()}`);
    const flags = [...key("if").matchAll(FLAG)].map((m) => m[1]);
    // What is left may ask for another job by name, and nothing else of `needs`.
    if (/\bneeds\b/i.test(key("if").replace(FLAG, "").replace(OTHER, ""))) throw new Error(`cannot read the condition of the job ${name[1]}`);
    found.set(name[1], { flag: flags[0] ?? "", needs: key("needs").match(/[\w-]+/g) ?? [], condition: key("if").trim(), text: part });
  }
  if (found.size === 0) throw new Error("no job found in the workflow");
  return found;
}

// The files (of `files`) that a text names. `folder` is the script's own folder, "" for a workflow.
export function named(text, folder, files) {
  const out = new Set();
  const whole = (dir) => files.filter((f) => f.startsWith(dir)).forEach((f) => out.add(f));
  for (const [token] of uncommented(text).matchAll(/[\w@.$*?{}\/-]+/g)) {
    // What comes after a variable or "../" that stands for a folder: $here/x.sh, ${root}/scripts/x.sh.
    const path = token.replace(/^(?:\$\{?\w+\}?\/|\.{1,2}\/)+/, "").replace(/[.\/]+$/, "");
    const rooted = /(?:^|\/)((?:scripts|docker|\.github)\/.*)$/.exec(path)?.[1];
    for (const p of [rooted, folder && posix.join(folder, path)]) {
      if (!p || !FOLDERS.test(p)) continue;
      const made = p.search(/[$*?{]/);
      // "$here/$name": a file beside the script, whichever. Any other variable ("$dir/$x") says nothing.
      if (made >= 0) {
        if (p === rooted || /^(\$\{?here\}?|\.)\//.test(token)) whole(p.slice(0, p.lastIndexOf("/", made) + 1));
      } else if (files.includes(p)) out.add(p);
      else if (p !== folder) whole(p + "/");
    }
  }
  return out;
}

// Every file a job's text reaches.
export function reached(text, files, read) {
  const pool = files.filter((f) => FOLDERS.test(f) && !f.startsWith(WORKFLOWS));
  const done = named(text, "", pool);
  for (const f of done) for (const g of named(read(f), posix.dirname(f), pool)) done.add(g);
  return done;
}

const list = (repo) =>
  execFileSync("git", ["-C", repo, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter(Boolean);
const reader = (repo) => (f) => (existsSync(resolve(repo, f)) ? readFileSync(resolve(repo, f), "utf8") : "");

// The detect-changes.sh flags of the CI jobs that use one of the changed files. A deleted file that a job still
// names counts too. A repository with no ci.yml has no jobs.
export function scriptFlags(repo, changed) {
  const touched = changed.filter((c) => FOLDERS.test(c) && !c.startsWith(WORKFLOWS));
  if (touched.length === 0 || !existsSync(resolve(repo, CI))) return [];
  const files = [...new Set([...list(repo), ...touched])];
  const read = reader(repo);
  const flags = new Set();
  for (const { flag, text } of jobs(read(CI)).values()) {
    if (!flag) continue;
    const used = reached(text, files, read);
    if (touched.some((c) => used.has(c))) flags.add(flag);
  }
  return [...flags];
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const files = list(repo);
  for (const workflow of files.filter((f) => f.startsWith(WORKFLOWS))) {
    for (const [name, { flag, text }] of jobs(reader(repo)(workflow))) {
      for (const f of [...reached(text, files, reader(repo))].sort()) console.log([posix.basename(workflow), name, flag || "-", f].join("\t"));
    }
  }
}
