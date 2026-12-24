// Rule guard for product rules 9, 10 and 12 (plan section 3) over every page of web/: no speech synthesis,
// no camera, microphone or screen capture, and none of the four trademarked load names in anything a user
// can see. The list is test/lib/rule-names.ts, the readers test/lib/rule-scan.ts and rule-web.ts.
// Screen-reader text (the companion's announcements, #1291) is not speech synthesis and needs no exception.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { WEB_DIR } from "../lib/browser.ts";
import { CAPTURE_APIS, SPEECH_APIS } from "../lib/rule-names.ts";
import { ruleFindings } from "../lib/rule-scan.ts";
import { webBundles, webFiles, webFindings } from "../lib/rule-web.ts";

const caught = (file: string, source: string): boolean => ruleFindings(file, source).length > 0;
const pages = readdirSync(join(WEB_DIR, "src"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

describe("rules 9, 10 and 12 in every page of web/", () => {
  it("the guard reads the pages, what they import from outside web/ and their bundles", async () => {
    const files = webFiles(WEB_DIR);
    for (const file of ["src/companion/index.html", "src/rider/app.ts", "src/room/room.css", "src/site/releases.json", "src/play/main.ts", "src/main.ts", "build.mjs"]) {
      assert.ok(files.includes(file), file);
    }
    const { inputs, outputs } = await webBundles(WEB_DIR);
    for (const part of ["player/app/src/core/clock/clock.ts", "player/scene/model/src/flash-marks.ts"]) assert.ok(inputs.some((f) => f.endsWith(part)), part);
    for (const out of ["companion/main.js", "rider/main.js", "site/main.js", "play/main.js", "main.js"]) assert.ok(outputs.some((o) => o.path === `unused/${out}`), out);
  });

  it("nothing breaks a rule", async () => {
    assert.deepEqual(await webFindings(WEB_DIR), []);
  });

  it("the companion's screen-reader announcements are allowed", () => {
    for (const file of ["src/companion/index.html", "src/companion/core/spoken.ts", "src/companion/app.ts", "src/companion/companion.css"]) {
      assert.deepEqual(ruleFindings(file, readFileSync(join(WEB_DIR, file), "utf8")), [], file);
    }
  });
});

describe("the guard fails in each page's folder", () => {
  const root = mkdtempSync(join(tmpdir(), "rule-guards-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  const web = join(root, "web");
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const plants: readonly (readonly [string, string, RegExp])[] = [
    ["speech.ts", 'export const s = () => speechSynthesis.speak(new SpeechSynthesisUtterance("go"));', /speechSynthesis \(rule 10/],
    ["capture.ts", "export const c = () => navigator.mediaDevices.getUserMedia({ video: true });", /getUserMedia \(rule 12/],
    ["load.ts", 'export const t = "TSS, Intensity Factor";', /"Intensity Factor" \(rule 9/],
    ["page.html", "<p>Training Stress Score</p>", /rule 9/],
    ["page.css", '.x::after { content: "Normalized Power"; }', /rule 9/],
  ];

  it("a file planted in every folder, a new one included, is found by its path", async () => {
    cpSync(join(WEB_DIR, "src"), join(web, "src"), { recursive: true });
    cpSync(join(WEB_DIR, "package.json"), join(web, "package.json")); // its `imports` map
    // What the pages import from outside web/ resolves in the copy too.
    for (const input of (await webBundles(WEB_DIR)).inputs.filter((f) => f.startsWith("../"))) cpSync(join(WEB_DIR, input), join(web, input));
    const folders = [...pages, "new-page", "new-page/deeper"];
    for (const page of ["companion", "rider", "room", "site", "play"]) assert.ok(folders.includes(page), page);
    for (const folder of folders) for (const [name, source] of plants) write(`web/src/${folder}/planted-${name}`, source);
    const found = await webFindings(web);
    for (const folder of folders) {
      for (const [name, , what] of plants) assert.ok(found.some((f) => f.startsWith(`src/${folder}/planted-${name}: `) && what.test(f)), `${folder}/${name}`);
    }
  });

  it("a module outside web/ that a page imports is read", async () => {
    write("outside.ts", 'export const label = "Intensity Factor";');
    write("web/src/new-page/main.ts", 'import { label } from "../../../outside.ts";\ndocument.title = label;');
    assert.ok((await webFindings(web)).some((f) => f.startsWith("../outside.ts: ")));
  });
});

describe("the guard catches each name and each way of writing it", () => {
  it("every API of the list, as a value, a member, a string key or destructured", () => {
    for (const name of [...SPEECH_APIS, ...CAPTURE_APIS]) {
      for (const source of [`const x = ${name};`, `const x = navigator.${name};`, `const x = window["${name}"];`, `const { ${name}: x } = window;`]) assert.ok(caught("m.ts", source), source);
    }
    assert.ok(caught("page.html", "<script>speechSynthesis.cancel()</script>"));
  });

  it("a file input that opens the camera or microphone", () => {
    assert.ok(caught("p.html", '<input type="file" accept="image/*" capture>'));
    assert.ok(caught("p.html", '<input capture="user" type="file">'));
    assert.ok(caught("m.ts", 'input.setAttribute("capture", "user");'));
    assert.ok(caught("m.ts", 'input.capture = "environment";'));
    assert.ok(caught("m.ts", 'el("input", { type: "file", capture: "user" });'));
  });

  it("each load name in a string, a template, a key, split strings, markup, CSS and JSON", () => {
    for (const name of ["TSS", "tss", "Training Stress Score", "training-stress score", "Normalized Power", "Normalised power", "Intensity Factor", "intensity_factor", "IntensityFactor", "Intensity\\nFactor"]) {
      assert.ok(caught("m.ts", `el.textContent = "Your ${name}";`), name);
    }
    for (const source of ["x = `TSS ${n}`;", "x = `${n} Intensity Factor`;", "x = { TSS: 82 };", 'x = "Intensity " + "Factor";', 'x = "Normalized " +\n  ("Po" + "wer");']) assert.ok(caught("m.ts", source), source);
    for (const source of ["<p>Intensity&nbsp;Factor</p>", "<p>Intensity<br>Factor</p>", '<img alt="TSS">']) assert.ok(caught("p.html", source), source);
    assert.ok(caught("p.css", '.x::before { content: "TSS"; }'));
    assert.ok(caught("d.json", '{ "notes": ["Normalized Power"] }'));
    assert.ok(caught("d.json", '{ "TSS": 82 }'));
    assert.ok(caught("image.xyz", ""), "a kind of file that is not read");
  });

  it("what is allowed: comments, live regions, event capture and words that only look alike", () => {
    assert.deepEqual(ruleFindings("m.ts", "// speechSynthesis, getUserMedia and TSS are banned\n/* Intensity Factor */ const spoken = 1;"), []);
    assert.deepEqual(ruleFindings("m.ts", 'node.addEventListener("click", f, { capture: true }); node.addEventListener("x", f, true);'), []);
    assert.deepEqual(ruleFindings("m.ts", 'x = "Intensity zone"; y = "stats, itss and the power of a factor"; const tss = 1;'), []);
    assert.deepEqual(ruleFindings("p.html", '<!-- TSS --><div role="status" aria-live="polite" name="capture"></div>'), []);
    assert.deepEqual(ruleFindings("p.css", "/* never TSS */ .spoken { color: red; }"), []);
  });
});
