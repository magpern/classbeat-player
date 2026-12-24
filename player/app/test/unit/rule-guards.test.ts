// Rule guard for product rules 9, 10 and 12 (plan section 3) over the desktop app and the phone app's own code:
// no speech synthesis, no camera, microphone or screen capture, and none of the four trademarked load names in
// anything a user can see. The list is web/test/lib/rule-names.ts, the reading rule-guards-read.ts.
// The app's permission handler refuses every request without naming a capture call, so no capture call needs an
// exception. The one exception is a word in three.js's shaders (BUNDLE_EXCEPTIONS).
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CAPTURE_APIS, LOAD_NAMES, SPEECH_APIS } from "../../../../web/test/lib/rule-names.ts";
import { BUILDS } from "../../build-config.mjs";
import { appFiles, BUNDLE_EXCEPTIONS, bundleFindings, bundles, fileFindings, findingsIn, mobileOwnFiles, NATIVE_NAMES } from "./rule-guards-read.ts";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MOBILE = join(APP, "..", "mobile");

// Pinned here, so a name taken off a list fails.
const SPEECH = ["speechSynthesis", "SpeechSynthesis", "SpeechSynthesisUtterance", "SpeechSynthesisVoice", "SpeechSynthesisEvent", "SpeechSynthesisErrorEvent"];
const CAPTURE = ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia", "getDisplayMedia", "MediaRecorder", "ImageCapture", "SpeechRecognition", "webkitSpeechRecognition"];
const LOADS = ["TSS", "Training Stress Score", "Normalized Power", "Intensity Factor"];
const NATIVE = [
  "speech synthesizer", "Windows speech", "Android speech", "a script that speaks", "a speaking program", "speech recognition",
  "Apple capture", "Android capture", "Windows capture", "Electron capture", "a capturing program",
];

describe("rules 9, 10 and 12 in the desktop and phone apps", () => {
  it("the desktop app's sources, pages, helpers and packaging break none", () => {
    const files = appFiles(APP);
    for (const file of [
      "src/main/main.ts", "src/main/hardening.ts", "src/main/linux-reader.ts", "src/main/readers/windows-script.ts", "src/core/link/macos-scripts.ts",
      "src/core/room/remote.ts", "src/preload/preload.ts", "src/renderer/room.html", "src/renderer/presenter.css", "packaging/probe.cjs", "build-config.mjs",
    ]) assert.ok(files.includes(file), file);
    assert.deepEqual(fileFindings(APP, files), []);
  });

  it("the built bundles break none", async () => {
    const outputs = await bundles(APP, BUILDS);
    for (const out of ["dist/main.cjs", "dist/preload.cjs", "dist/room-preload.cjs", "dist/presenter.js", "dist/classlist.js", "dist/room.js", "dist/room-scene.js", "dist/presenter.css"]) {
      assert.ok(outputs.some((o) => o.path === out), out);
    }
    assert.deepEqual(bundleFindings(outputs), []);
  });

  it("the one exception is a shader variable of three.js in the room's scene", async () => {
    assert.deepEqual([...BUNDLE_EXCEPTIONS].map(([path, re]) => [path, re.source]), [["dist/room-scene.js", "\\bspecularIntensityFactor\\b"]]);
    const scene = (await bundles(APP, BUILDS)).find((o) => o.path === "dist/room-scene.js")!;
    assert.match(scene.text, /\bspecularIntensityFactor\b/, "still needed");
    for (const [path, text] of [["dist/room.js", 'x = "specularIntensityFactor";'], ["dist/room-scene.js", 'x = "Intensity Factor";'], ["dist/room-scene.js", "let intensityFactorText;x={intensityFactor:1}"]]) {
      assert.notDeepEqual(bundleFindings([{ path: path!, text: text! }]), [], `${path}: ${text}`);
    }
  });

  it("the phone app's own code breaks none", () => {
    const files = mobileOwnFiles(MOBILE);
    for (const file of ["src/main.ts", "src/rider/app.ts", "build.mjs", "android/app/src/main/AndroidManifest.xml", "ios/App/App/AppDelegate.swift", "ios/App/App/Info.plist"]) {
      assert.ok(files.includes(file), file);
    }
    for (const kind of [".kt", ".swift"]) assert.ok(files.filter((f) => f.endsWith(kind)).length > 40, kind);
    assert.deepEqual(fileFindings(MOBILE, files), []);
  });

  it("the lists hold the names of the rules", () => {
    for (const name of SPEECH) assert.ok(SPEECH_APIS.includes(name), name);
    for (const name of CAPTURE) assert.ok(CAPTURE_APIS.includes(name), name);
    assert.deepEqual(LOAD_NAMES.map(([name]) => name), LOADS);
    assert.deepEqual(NATIVE_NAMES.map(([label]) => label).filter((l) => NATIVE.includes(l)), NATIVE);
  });
});

describe("the guard of rules 9, 10 and 12 fails on each kind", () => {
  const root = mkdtempSync(join(tmpdir(), "rule-guards-"));
  after(() => rmSync(root, { recursive: true, force: true }));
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
    ["script.ts", 'export const js = "speechSynthesis.cancel()";', /speechSynthesis \(rule 10/],
    ["helper.ts", "export const ps = `Add-Type -AssemblyName System.Speech`;", /Windows speech/],
  ];

  it("a file planted in every folder of the app, a new one included, is found by its path", () => {
    for (const part of ["src", "packaging"]) cpSync(join(APP, part), join(root, "app", part), { recursive: true });
    const folders = ["src/main", "src/main/readers", "src/core", "src/preload", "src/renderer", "packaging", "src/new/deeper", "new-folder"];
    for (const folder of folders) for (const [name, source] of plants) write(`app/${folder}/planted-${name}`, source);
    const found = fileFindings(join(root, "app"), appFiles(join(root, "app")));
    for (const folder of folders) {
      for (const [name, , what] of plants) assert.ok(found.some((f) => f.startsWith(`${folder}/planted-${name}: `) && what.test(f)), `${folder}/${name}`);
    }
  });

  it("a built bundle, also with what it imports from outside", async () => {
    write("outside.ts", 'export const label = "Intensity Factor";');
    write("built/entry.ts", 'import { label } from "../outside.ts";\ndocument.title = label;\nvoid navigator.mediaDevices.getUserMedia({ audio: true });\nspeechSynthesis.cancel();');
    const found = bundleFindings(await bundles(join(root, "built"), [{ ...BUILDS[3]!, entryPoints: ["entry.ts"], outfile: "out.js" }]));
    for (const what of [/"Intensity Factor" \(rule 9/, /getUserMedia/, /speechSynthesis/]) assert.ok(found.some((f) => f.startsWith("out.js: ") && what.test(f)), String(what));
  });

  it("the phone app's Kotlin, Swift, XML and pages", () => {
    const planted: readonly (readonly [string, string, RegExp])[] = [
      ["android/app/src/main/kotlin/P.kt", "val t = TextToSpeech(context, null)", /Android speech/],
      ["android/app/src/main/kotlin/L.kt", 'val label = "Normalized Power"', /rule 9/],
      ["android/app/src/main/res/values/s.xml", '<resources><string name="a">Intensity Factor</string></resources>', /rule 9/],
      ["ios/App/App/S.swift", "let s = AVSpeechSynthesizer()", /speech synthesizer/],
      ["ios/App/App/C.swift", 'let url = "https://x"; let c = AVCaptureSession()', /Apple capture/],
      ["src/page.ts", 'document.title = "TSS";', /rule 9/],
    ];
    for (const [file, source] of planted) write(`phone/${file}`, source);
    for (const file of ["build.mjs", "build-config.mjs"]) write(`phone/${file}`, "");
    const found = fileFindings(join(root, "phone"), mobileOwnFiles(join(root, "phone")));
    for (const [file, , what] of planted) assert.ok(found.some((f) => f.startsWith(`${file}: `) && what.test(f)), file);
  });

  it("every API of the list and every native name", () => {
    for (const name of [...SPEECH, ...CAPTURE]) {
      for (const source of [`const x = navigator.${name};`, `const x = window["${name}"];`, `const js = "new ${name}()";`]) assert.ok(findingsIn("m.ts", source).length > 0, source);
    }
    for (const [label, , sample] of NATIVE_NAMES) {
      for (const path of ["m.ts", "m.kt", "m.swift"]) {
        const source = path === "m.ts" ? `export const s = ${JSON.stringify(sample)};` : sample;
        assert.ok(findingsIn(path, source).includes(`${label} (rule 10 or 12)`), `${path}: ${source}`);
      }
    }
  });

  it("every load name", () => {
    for (const name of LOADS) for (const path of ["m.ts", "m.kt", "m.swift"]) assert.ok(findingsIn(path, `val x = "${name}"`).length > 0, `${path}: ${name}`);
    assert.ok(findingsIn("strings.xml", "<string>Training&#32;Stress Score</string>").length > 0);
    assert.ok(findingsIn("image.xyz", "").length > 0, "a kind of file that is not read");
  });

  it("reading nothing", () => {
    mkdirSync(join(root, "empty"), { recursive: true });
    assert.notDeepEqual(fileFindings(join(root, "empty"), appFiles(join(root, "empty"))), []);
    assert.notDeepEqual(bundleFindings([]), []);
    assert.throws(() => mobileOwnFiles(join(root, "empty")));
  });

  it("what is allowed: comments, refusing permission requests, choosing an audio output and words that only look alike", () => {
    const allowed: readonly (readonly [string, string])[] = [
      ["m.ts", "// speechSynthesis, desktopCapturer and TSS are banned\n/* SAPI.SpVoice */ const spoken = 1;"],
      ["m.ts", "ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));"],
      ["m.swift", 'func webView(requestMediaCapturePermissionFor origin: WKSecurityOrigin, type: WKMediaCaptureType) { self.say("waiting") }'],
      ["m.ts", "const all = await navigator.mediaDevices.enumerateDevices(); await audio.setSinkId(id);"],
      ["m.ts", 'const say = (failed: boolean): void => {}; say(true); x = "Windows cannot say where a folder is";'],
      ["m.kt", '// no TextToSpeech\n/* AVCapture */ val words = "Intensity zone"'],
      ["m.swift", "// AVSpeechSynthesizer is not used\nlet a = 1"],
    ];
    for (const [file, source] of allowed) assert.deepEqual(findingsIn(file, source), [], source);
  });
});
