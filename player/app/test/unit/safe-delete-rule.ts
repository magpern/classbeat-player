// The source rule of the one recursive deletion (main/safe-delete.ts): what every other source of the
// desktop app may do with the file system's delete calls. Allowed: `rmSync(<one path>, { force: true })`,
// which deletes a single file or link and refuses a folder. Everything else that could take a tree is not.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { APP_SRC, sourceOf } from "./rule-sources.ts";

export function filesIn(dir = APP_SRC): { path: string; text: string }[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return filesIn(p);
    return /\.(ts|mjs|cjs|js)$/.test(n) ? [{ path: relative(APP_SRC, p), text: readFileSync(p, "utf8") }] : [];
  });
}

const FS = String.raw`["'](?:node:)?fs(?:\/promises)?["']`;
const NAMED = new RegExp(String.raw`import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*${FS}`, "g");
const ANY = new RegExp(FS, "g");
const FORBIDDEN = /^(?:rm|rmdir|rmdirSync|promises|default)$/;
/** Under another name, the checks of the calls below would not see it. */
const RENAMED = /^["']?(?:rm|rmdir|unlink)(?:Sync)?["']?\s+as\s/;
const ONE_FILE = /\brmSync\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?, \{ force: true \}\)/g;

/** What breaks the rule in one source, one line each. */
export function sourceGaps(path: string, text: string): string[] {
  const code = sourceOf(path)(text);
  const gaps: string[] = [];
  const imports = [...code.matchAll(NAMED)];
  if (imports.length !== [...code.matchAll(ANY)].length) gaps.push(`${path}: the file system is taken whole, not by named imports`);
  for (const m of imports) for (const n of m[1]!.split(",")) {
    const name = n.replace(/^\s*type\s+/, "").trim();
    if (FORBIDDEN.test(name.split(/\s/)[0]!.replace(/["']/g, "")) || RENAMED.test(name)) gaps.push(`${path}: imports ${name}`);
  }
  const body = code.replace(NAMED, "");
  if ([...body.matchAll(/\brmSync\b/g)].length !== [...body.matchAll(ONE_FILE)].length) gaps.push(`${path}: rmSync is used for more than one file`);
  return gaps;
}
