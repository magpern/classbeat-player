// Which files of the web lane the rule guard reads (rule-scan.ts). It takes everything but a few named
// folders, so a new page or folder is covered with no entry, and follows the imports of every module under
// src/ out of the package (the class clock, the flash marks), as the shipped bundles do.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { build } from "esbuild";
import { BINARY, ruleFindings } from "./rule-scan.ts";

/** Not part of any page: installed and built files, and the tests with their fakes and planted examples. */
const NOT_PAGES = new Set(["node_modules", "dist", "screenshots", "test", "package-lock.json"]);

/** Every file of the web package a page could be made of, as paths from `webDir` with forward slashes. */
export function webFiles(webDir: string): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (dir === webDir && NOT_PAGES.has(e.name)) return [];
      return e.isDirectory() ? walk(path) : [relative(webDir, path).split(sep).join("/")];
    });
  return walk(webDir).sort();
}

/** Every module under src/ and everything it imports, and the text of the bundles they make. */
export async function webBundles(webDir: string): Promise<{ inputs: string[]; outputs: { path: string; text: string }[] }> {
  const entryPoints = webFiles(webDir).filter((f) => f.startsWith("src/") && /\.[cm]?[tj]s$/.test(f) && !f.endsWith(".d.ts"));
  const result = await build({
    absWorkingDir: webDir,
    entryPoints,
    bundle: true,
    format: "iife",
    target: "chrome130",
    outbase: "src",
    outdir: "unused",
    loader: { ".woff2": "file" },
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const outputs = result.outputFiles.filter((f) => /\.(js|css)$/.test(f.path)).map((f) => ({ path: relative(webDir, f.path).split(sep).join("/"), text: f.text }));
  return { inputs: Object.keys(result.metafile.inputs), outputs };
}

/** Every finding in the web package's files, in what they import and in the bundles, each with its file. */
export async function webFindings(webDir: string): Promise<string[]> {
  const { inputs, outputs } = await webBundles(webDir);
  const found: string[] = [];
  const read = (path: string, text: string): void => void found.push(...ruleFindings(path, text).map((what) => `${path}: ${what}`));
  for (const path of new Set([...webFiles(webDir), ...inputs])) if (!BINARY.test(path)) read(path, readFileSync(join(webDir, path), "utf8"));
  for (const out of outputs) read(out.path, out.text);
  return found;
}
