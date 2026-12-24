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
import { appFiles, BUNDLE_EXCEPTIONS, bundleFindings, bundles, fileFindings, findingsIn, mobileOwnFiles } from "./rule-guards-read.ts";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MOBILE = join(APP, "..", "mobile");

// Pinned here, so a name taken off a list fails.
const SPEECH = ["speechSynthesis", "SpeechSynthesis", "SpeechSynthesisUtterance", "SpeechSynthesisVoice", "SpeechSynthesisEvent", "SpeechSynthesisErrorEvent"];
const CAPTURE = ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia", "getDisplayMedia", "MediaRecorder", "ImageCapture", "SpeechRecognition", "webkitSpeechRecognition"];
const LOADS = ["TSS", "Training Stress Score", "Normalized Power", "Intensity Factor"];
// A line for each native name, pinned here, so an entry taken off or narrowed fails.
const NATIVE: readonly (readonly [string, string])[] = [
  ["SpeechSynthesizer", "let s = AVSpeechSynthesizer()"],
  ["SpeechUtterance", "let u = AVSpeechUtterance(string: cue)"],
  ["System.Speech", "Add-Type -AssemblyName System.Speech"],
  ["SpVoice", "New-Object -ComObject SpVoice"],
  ["SAPI", "$v = New-Object -ComObject SAPI.Voice"],
  ["TextToSpeech", "val t = TextToSpeech(context, null)"],
  ["UtteranceProgressListener", "object : UtteranceProgressListener() {}"],
  ["espeak", "espeak-ng go"],
  ["spd-say", "spd-say go"],
  ["SFSpeech", "SFSpeechRecognizer()"],
  ["SpeechRecognizer", "SpeechRecognizer.createSpeechRecognizer(context)"],
  ["RecognizerIntent", "Intent(RecognizerIntent.EXTRA_LANGUAGE)"],
  ["ACTION_RECOGNIZE_SPEECH", "Intent(ACTION_RECOGNIZE_SPEECH)"],
  ["AVCapture", "AVCaptureSession()"],
  ["AVAudioRecorder", "AVAudioRecorder(url: u, settings: [:])"],
  ["AVAudioEngine input", "let e = AVAudioEngine(); e.inputNode.installTap()"],
  ["UIImagePickerController", "UIImagePickerController()"],
  ["DataScannerViewController", "DataScannerViewController(recognizedDataTypes: [])"],
  ["RPScreenRecorder", "RPScreenRecorder.shared()"],
  ["SCStream", "SCStream(filter: f, configuration: c, delegate: nil)"],
  ["ARSession", "let s = ARSession()"],
  ["ARView", "let v = ARView(frame: .zero)"],
  ["camera2", "import android.hardware.camera2.CameraDevice"],
  ["android.hardware.Camera", "import android.hardware.Camera"],
  ["androidx.camera", "import androidx.camera.view.PreviewView"],
  ["CameraManager", "val m: CameraManager"],
  ["CAMERA_SERVICE", "getSystemService(Context.CAMERA_SERVICE)"],
  ["ProcessCameraProvider", "ProcessCameraProvider.getInstance(context)"],
  ["AudioRecord", "val r = AudioRecord(source, rate, channels, format, size)"],
  ["MediaProjection", "val p: MediaProjectionManager"],
  ["TakePicture", "registerForActivityResult(ActivityResultContracts.TakePicturePreview()) {}"],
  ["TakeVideo", "registerForActivityResult(ActivityResultContracts.TakeVideo()) {}"],
  ["CaptureVideo", "registerForActivityResult(ActivityResultContracts.CaptureVideo()) {}"],
  ["IMAGE_CAPTURE", "Intent(MediaStore.ACTION_IMAGE_CAPTURE)"],
  ["VIDEO_CAPTURE", "Intent(MediaStore.ACTION_VIDEO_CAPTURE)"],
  ["a page's video capture granted on Android", "request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))"],
  ["a page's audio capture granted on Android", "request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))"],
  ["a page's capture granted on iOS", "func webView(requestMediaCapturePermissionFor o: O) { decisionHandler(.grant) }"],
  ["Windows.Media.Capture", "using namespace Windows.Media.Capture"],
  ["MediaCapture", "$c = New-Object MediaCapture"],
  ["desktopCapturer", 'import { desktopCapturer } from "electron";'],
  ["screencapture", "screencapture x.png"],
  ["imagesnap", "imagesnap x.jpg"],
  ["arecord", "arecord -d 1 x.wav"],
  ["parecord", "parecord x.wav"],
  ["pw-record", "pw-record x.wav"],
];

// Speaking commands, each in a line of code.
const COMMAND_LINES: readonly (readonly [string, string])[] = [
  ["say by its path", 'const bin = "/usr/bin/say";'],
  ["say as a call's program", 'run("say", [cue]);'],
  ["say as a call's program", 'const child = nodeSpawn("say", [cue], {});'],
  ["say at the start of a string", 'const lines = ["say playlistUriText"];'],
  ["say at the start of a string", "exec(`say ${cue}`);"],
  ["say at the start of a string", 'execSync("say go");'],
  ["say at the start of a string", 'const line = "say (item 1 of argv)";'],
  ["say at the start of a script line", "const script = `on run argv\n  say (item 1 of argv)\nend run`;"],
  ["say at the start of a script line", "const script = `on run\n\tsay \"go\"\nend run`;"],
  ["to say in a script", 'const s = "tell application \\"System Events\\" to say cue";'],
  ["say from a JavaScript for Automation script", 'const s = "app.includeStandardAdditions = true; app.say(cue)";'],
  ["the say package", 'import say from "say";'],
  ["the say package", 'import "say";'],
  ["say as a call's program", 'const say = require("say");'],
];

const BUNDLES = [
  "dist/classlist.css", "dist/classlist.js", "dist/main.cjs", "dist/preload.cjs", "dist/presenter.css", "dist/presenter.js",
  "dist/room-preload.cjs", "dist/room-scene.css", "dist/room-scene.js", "dist/room.css", "dist/room.js",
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

  it("the built bundles break none, and each of them is read", async () => {
    const outputs = await bundles(APP, BUILDS);
    assert.deepEqual(outputs.map((o) => o.path).sort(), BUNDLES);
    assert.deepEqual(bundleFindings(outputs), []);
    for (const path of BUNDLES) {
      const planted = outputs.map((o) => (o.path === path ? { path, text: `${o.text}\nx = "Intensity Factor";` } : o));
      assert.ok(bundleFindings(planted).some((f) => f.startsWith(`${path}: "Intensity Factor"`)), path);
    }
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

  it("the web's lists hold the names of the rules", () => {
    for (const name of SPEECH) assert.ok(SPEECH_APIS.includes(name), name);
    for (const name of CAPTURE) assert.ok(CAPTURE_APIS.includes(name), name);
    assert.deepEqual(LOAD_NAMES.map(([name]) => name), LOADS);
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
    ["helper.ts", "export const ps = `Add-Type -AssemblyName System.Speech`;", /System\.Speech/],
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
      ["android/app/src/main/kotlin/P.kt", "val t = TextToSpeech(context, null)", /TextToSpeech/],
      ["android/app/src/main/kotlin/L.kt", 'val label = "Normalized Power"', /rule 9/],
      ["android/app/src/main/res/values/s.xml", '<resources><string name="a">Intensity Factor</string></resources>', /rule 9/],
      ["ios/App/App/S.swift", "let s = AVSpeechSynthesizer()", /SpeechSynthesizer/],
      ["ios/App/App/C.swift", 'let url = "https://x"; let c = AVCaptureSession()', /AVCapture/],
      ["src/page.ts", 'document.title = "TSS";', /rule 9/],
    ];
    for (const [file, source] of planted) write(`phone/${file}`, source);
    for (const file of ["build.mjs", "build-config.mjs"]) write(`phone/${file}`, "");
    const found = fileFindings(join(root, "phone"), mobileOwnFiles(join(root, "phone")));
    for (const [file, , what] of planted) assert.ok(found.some((f) => f.startsWith(`${file}: `) && what.test(f)), file);
  });

  it("every API of the list", () => {
    for (const name of [...SPEECH, ...CAPTURE]) {
      for (const source of [`const x = navigator.${name};`, `const x = window["${name}"];`, `const js = "new ${name}()";`]) assert.ok(findingsIn("m.ts", source).length > 0, source);
    }
  });

  it("every native name", () => {
    for (const [name, line] of NATIVE) {
      for (const path of ["m.kt", "m.swift"]) assert.ok(findingsIn(path, line).includes(`${name} (rule 10 or 12)`), `${path}: ${line}`);
      const inString = `export const s = ${JSON.stringify(line)};`;
      assert.ok(findingsIn("m.ts", inString).includes(`${name} (rule 10 or 12)`), inString);
    }
  });

  it("a speaking command in a script or a call", () => {
    for (const [name, line] of COMMAND_LINES) {
      for (const [path, source] of [["m.ts", line], ["p.html", `<p>x</p><script>${line}</script>`]] as const) {
        assert.ok(findingsIn(path, source).includes(`${name} (rule 10 or 12)`), `${path}: ${source}`);
      }
    }
    assert.ok(findingsIn("package.json", '{ "dependencies": { "say": "0.16.0" } }').includes("the say package (rule 10 or 12)"));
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
      ["m.ts", 'x = \'The screen will say "Paused"\';'],
      ["p.html", '<p>The screen will say "Paused"</p>\n<p>\nsay it again</p>'],
      ["p.html", "<script>// speechSynthesis, say and TSS\n/* getUserMedia */ const a = 1;</script><style>/* AVCapture */</style>"],
      ["m.xml", '<string name="a">Tap to say yes</string>'],
      ["m.ts", "app.includeStandardAdditions = true; app.doShellScript(x);"],
      ["m.kt", "when (r) { PermissionRequest.RESOURCE_VIDEO_CAPTURE -> request.deny() }"],
      ["m.swift", "let engine = AVAudioEngine()"],
    ];
    for (const [file, source] of allowed) assert.deepEqual(findingsIn(file, source), [], source);
  });
});
