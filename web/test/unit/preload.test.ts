// The list of fonts the served pages ask for first (issue #1188, src/design/preload.ts): read from
// tokens.css, so that it follows a face that is renamed or added there.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PRELOADS, fontFaces, withPreloads } from "../../src/design/preload.ts";

const DESIGN = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "design");
const tokens = readFileSync(join(DESIGN, "tokens.css"), "utf8");
const PAGE = '<head>\n<title>t</title>\n<link rel="stylesheet" href="/x.css">\n</head>\n';
const HEADLINE = PRELOADS.control;
const preloaded = (css: string, wanted = HEADLINE): string[] => [...withPreloads(PAGE, css, wanted, "/f/").matchAll(/rel="preload" href="\/f\/([^"]+)"/g)].map((m) => m[1]);
const face = (family: string, weight: number, file: string): string => `\n@font-face {\n  font-family: "${family}";\n  src: url("fonts/${file}") format("woff2");\n  font-weight: ${weight};\n}\n`;

describe("the fonts a page asks for first", () => {
  it("reads every face of tokens.css, each with a file that exists", () => {
    const faces = fontFaces(tokens);
    assert.equal(faces.length, tokens.match(/@font-face/g)?.length);
    for (const f of faces) assert.ok(existsSync(join(DESIGN, "fonts", f.file)), f.file);
  });

  it("each page asks for faces that tokens.css has, each file once, ahead of the stylesheets, as a CORS font", () => {
    for (const wanted of Object.values(PRELOADS)) {
      const files = preloaded(tokens, wanted);
      assert.ok(files.length > 0);
      assert.equal(new Set(files).size, files.length);
      const html = withPreloads(PAGE, tokens, wanted, "/f/");
      for (const link of html.match(/<link rel="preload"[^>]*>/g) ?? []) assert.match(link, /as="font" type="font\/woff2" crossorigin>$/);
      assert.ok(html.lastIndexOf('rel="preload"') < html.indexOf('rel="stylesheet"'));
    }
    assert.equal(preloaded(tokens, [...HEADLINE, ...HEADLINE]).length, 1);
  });

  it("follows a renamed file and a renamed family", () => {
    const [file] = preloaded(tokens);
    assert.deepEqual(preloaded(tokens.replaceAll(file, "renamed.woff2")), ["renamed.woff2"]);
    assert.deepEqual(preloaded(tokens.replaceAll("Big Shoulders Display", "Another Name")), [file]);
  });

  it("follows an added face of the same family and weight, and takes no other", () => {
    const before = preloaded(tokens);
    assert.deepEqual(preloaded(tokens + face("Big Shoulders Display", 800, "more.woff2")), [...before, "more.woff2"]);
    assert.deepEqual(preloaded(tokens + face("Big Shoulders Display", 900, "heavy.woff2") + face("Other", 800, "other.woff2")), before);
  });

  it("stops the build when a page's face is gone, a rule is not understood or there is no stylesheet", () => {
    assert.throws(() => preloaded(tokens.replaceAll("font-weight: 800", "font-weight: 850")), /no face/);
    assert.throws(() => fontFaces('@font-face { font-family: "X"; src: url("x.ttf"); font-weight: 400; }'), /not understood/);
    assert.throws(() => withPreloads("<head></head>", tokens, HEADLINE, "/f/"), /no stylesheet/);
  });
});
