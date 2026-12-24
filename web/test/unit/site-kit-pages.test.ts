// Every page built from the website's blocks (src/site/ui/kit.ts) has the one live region, from the
// start, and starts what writes it: the blocks are no live regions themselves, so without it a
// plate, a note or a working line would not be told (issue #1295).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const KIT = resolve(SRC, "site/ui/kit.ts");

/** Every file a file's imports lead to, itself included. */
function reached(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s[^;]*?["'](\.{1,2}\/[^"']+\.ts)["'];/gm)) reached(resolve(dirname(file), m[1]), seen);
  return seen;
}

describe("pages built from the site's blocks", () => {
  const pages = readdirSync(SRC, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(resolve(SRC, d.name, "index.html")) && existsSync(resolve(SRC, d.name, "main.ts")))
    .filter((d) => reached(resolve(SRC, d.name, "main.ts")).has(KIT))
    .map((d) => d.name);

  it("are the website and the web player", () => assert.deepEqual(pages.sort(), ["play", "site"]));

  for (const name of pages) {
    it(`${name}: has the region from the start and writes it`, () => {
      assert.match(readFileSync(resolve(SRC, name, "index.html"), "utf8"), /<div id="spoken" role="status" aria-atomic="true"><\/div>/);
      assert.match(readFileSync(resolve(SRC, name, "main.ts"), "utf8"), /^announce\(\);$/m);
    });
  }
});
