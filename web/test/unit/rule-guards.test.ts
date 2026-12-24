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
import { CAPTURE_APIS, LOAD_NAMES, SPEECH_APIS } from "../lib/rule-names.ts";
import { ruleFindings } from "../lib/rule-scan.ts";
import { webBundles, webFiles, webFindings } from "../lib/rule-web.ts";

// Pinned here, so a name taken off the list fails.
const SPEECH = ["speechSynthesis", "SpeechSynthesis", "SpeechSynthesisUtterance", "SpeechSynthesisVoice", "SpeechSynthesisEvent", "SpeechSynthesisErrorEvent"];
const CAPTURE = ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia", "getDisplayMedia", "MediaRecorder", "ImageCapture", "SpeechRecognition", "webkitSpeechRecognition"];
const LOADS = ["TSS", "Training Stress Score", "Normalized Power", "Intensity Factor"];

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
      // The bundles are read too.
      for (const [name, , what] of plants.filter(([file]) => file.endsWith(".ts"))) {
        const bundle = `unused/${folder}/planted-${name.replace(/ts$/, "js")}: `;
        assert.ok(found.some((f) => f.startsWith(bundle) && what.test(f)), bundle);
      }
    }
  });

  it("a module outside web/ that a page imports is read", async () => {
    write("outside.ts", 'export const label = "Intensity Factor";');
    write("web/src/new-page/main.ts", 'import { label } from "../../../outside.ts";\ndocument.title = label;');
    assert.ok((await webFindings(web)).some((f) => f.startsWith("../outside.ts: ")));
  });
});

describe("the guard catches each name and each way of writing it", () => {
  it("the list holds the names of the rules", () => {
    for (const name of SPEECH) assert.ok(SPEECH_APIS.includes(name), name);
    for (const name of CAPTURE) assert.ok(CAPTURE_APIS.includes(name), name);
    assert.deepEqual(LOAD_NAMES.map(([name]) => name), LOADS);
  });

  it("every API of the list, as a value, a member, a string key or destructured", () => {
    for (const name of [...SPEECH, ...CAPTURE]) {
      for (const source of [`const x = ${name};`, `const x = navigator.${name};`, `const x = window["${name}"];`, `const { ${name}: x } = window;`]) assert.ok(caught("m.ts", source), source);
    }
    for (const source of ["<script>speechSynthesis.cancel()</script>", '<button onclick="speechSynthesis.cancel()">x</button>']) assert.ok(caught("page.html", source), source);
  });

  it("a file input that opens the camera or microphone, and a frame allowed to", () => {
    for (const source of ['<input type="file" accept="image/*" capture>', '<input capture="user" type="file">', '<iframe allow="camera; microphone"></iframe>', '<iframe src="/x" allow="display-capture"></iframe>']) {
      assert.ok(caught("p.html", source), source);
    }
    for (const source of [
      'input.setAttribute("capture", "user");',
      'input.toggleAttribute("capture");',
      'input.capture = "environment";',
      'input["capture"] = "user";',
      'el("input", { type: "file", capture: true });',
      'el("input", { type: "file", capture: "" });',
      'el("input", { capture: "user" });',
      'frame.allow = "microphone";',
      'frame.setAttribute("allow", "camera");',
      "x = '<input type=file capture>';",
    ]) assert.ok(caught("m.ts", source), source);
  });

  it("each load name in a string, a template, a key, joined strings, markup, CSS and JSON", () => {
    for (const name of ["TSS", "Training Stress Score", "training-stress score", "Normalized Power", "Normalised power", "Intensity Factor", "intensity_factor", "IntensityFactor", "Intensity\\nFactor"]) {
      assert.ok(caught("m.ts", `el.textContent = "Your ${name}";`), name);
    }
    for (const name of ["tss", "TSSs", "hrTSS", "rTSS", "hrTss", "rtss", "TSS82", "82TSS", "tss82", "weekly_tss", "weeklyTss", "WEEKLYTSS"]) assert.ok(caught("m.ts", `x = "${name}";`), name);
    for (const source of [
      "x = `TSS ${n}`;", "x = `${n} Intensity Factor`;", "x = { TSS: 82 };", 'x = "Intensity " + "Factor";', 'x = "Normalized " +\n  ("Po" + "wer");',
      'x = `Intensity ${"Factor"}`;', 'const f = "Factor"; x = `Intensity ${f}: ${n}`;', 'const p = "Power" as const; x = "Normalized " + p;',
    ]) assert.ok(caught("m.ts", source), source);
    for (const source of [
      "<p>Intensity&nbsp;Factor</p>", "<p>Intensity&#32;Factor</p>", "<p>Intensity&#x20;Factor</p>", "<p>&#84;SS</p>", "<p>Intensity&thinsp;Factor</p>", "<p>Inten&shy;sity Factor</p>",
      "<p>Intensity<br>Factor</p>", "<p>Inten<wbr>sity Factor</p>", "<p><b>T</b>SS</p>", '<p>Norm<span class="a>b">alized</span> Power</p>', '<img alt="TSS">',
    ]) assert.ok(caught("p.html", source), source);
    for (const source of [
      '.x::before { content: "TSS"; }', '.x::before { content: "\\54 SS"; }', '.x::before { content: "Intensity\\20 Factor"; }', '.x::before { content: "Inten\\\nsity Factor"; }',
      '.x::before { content: "Intensity " "Factor"; }', ".x::before { content: 'Normal' /* - */ 'ized Power'; }",
    ]) assert.ok(caught("p.css", source), source);
    assert.ok(caught("p.html", '<style>.x::before { content: "T" "SS"; }</style>'));
    assert.ok(caught("d.json", '{ "notes": ["Normalized Power"] }'));
    assert.ok(caught("d.json", '{ "TSS": 82 }'));
    assert.ok(caught("image.xyz", ""), "a kind of file that is not read");
  });

  it("code or styles loaded from an address on the network", () => {
    for (const source of ['import "https://cdn.example/x.js";', 'import { a } from "//cdn.example/x.js";', 'export * from "http://cdn.example/x.js";', 'await import("https://cdn.example/x.js");', 'new Worker("https://cdn.example/w.js");']) {
      assert.ok(caught("m.ts", source), source);
    }
    for (const source of ['<script src="https://cdn.example/x.js"></script>', '<link rel="stylesheet" href="//cdn.example/x.css">']) assert.ok(caught("p.html", source), source);
    assert.ok(caught("p.css", '@import url("https://cdn.example/x.css");'));
  });

  it("what is allowed: comments, live regions, choosing an audio output, event capture and words that only look alike", () => {
    const allowed: readonly (readonly [string, string])[] = [
      ["m.ts", "// speechSynthesis, getUserMedia and TSS are banned\n/* Intensity Factor */ const spoken = 1;"],
      ["m.ts", "const all = await navigator.mediaDevices.enumerateDevices(); await navigator.mediaDevices.selectAudioOutput();"],
      ["m.ts", 'navigator.mediaDevices.addEventListener("devicechange", f); await audio.setSinkId(id);'],
      ["m.ts", 'node.addEventListener("click", f, { capture: true }); node.addEventListener("x", f, true);'],
      ["m.ts", 'state.capture = "none"; x = { capture: "a photo" }; import("./local.ts"); a.href = "https://example.test/";'],
      ["m.ts", 'x = "Intensity zone"; y = "stats, itss, tsssk, setSsid, bitsSent and the power of a factor"; const tss = 1;'],
      ["p.html", '<!-- TSS --><div role="status" aria-live="polite" name="capture">Intensity</div><div>zone</div>'],
      ["p.html", "<script>// speechSynthesis and TSS\n</script><style>/* Intensity Factor */</style>"],
      ["p.html", '<iframe allow="fullscreen; camera \'none\'"></iframe><a href="https://example.test/">x</a>'],
      ["p.css", "/* never TSS */ .spoken { color: red; }"],
    ];
    for (const [file, source] of allowed) assert.deepEqual(ruleFindings(file, source), [], source);
  });
});
