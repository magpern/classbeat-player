// The rule guards over the iOS app's Swift and Objective-C (issue #894, ADR 0016 sections 2 and 8):
// a per-file import allowlist, the banned names (no player or recorder, no camera, no speech, no
// Spotify, no network, no file reads, no Bluetooth writes), the one web view factory, script handlers only in its lock, and web view
// inspection in a debug build only. Each check is shown to fail on a planted example.
import assert from "node:assert/strict";
import { join, sep } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { BACKEND_TRANSPORT, networkOutside, URL_SESSION } from "./ios-transport-rules.ts";
import { bans, hitsWhen, iosText, isSwift, NATIVE_SOURCE, objcFiles, swiftFiles } from "./ios-sources.ts";
import { declaredIn, OWN } from "./ios-own-names.ts";
import { namedLikeTheSystem, reachesElsewhere, unlistedName } from "./ios-reach.ts";
import { swiftCode, swiftSource } from "./swift-lex.ts";

const posix = (path: string): string => path.split(sep).join("/");

/** The modules the app may import (ADR 0016 section 8); a test may also import XCTest and the app. */
const APP_MODULES = new Set(["Foundation", "UIKit", "WebKit", "LocalAuthentication", "Security", "Capacitor"]);
const TEST_MODULES = new Set([...APP_MODULES, "XCTest", "@testable App"]);

/** Every Swift file and exactly what it imports. A new file, or a new import, is added here. */
const IMPORTS: Readonly<Record<string, readonly string[]>> = {
  "ios/App/App/AlertScreens.swift": ["UIKit"],
  "ios/App/App/AppDelegate.swift": ["UIKit"],
  "ios/App/App/BackendTransport.swift": ["Foundation"],
  "ios/App/App/BridgeFilter.swift": ["WebKit"],
  "ios/App/App/ClassCacheFolder.swift": ["Foundation"],
  "ios/App/App/DefaultsModeStore.swift": ["Foundation"],
  "ios/App/App/DeviceLock.swift": ["Foundation", "LocalAuthentication"],
  "ios/App/App/DisplayNavigation.swift": ["Foundation", "WebKit"],
  "ios/App/App/DisplayScene.swift": ["UIKit", "WebKit"],
  "ios/App/App/ExternalDisplay.swift": [],
  "ios/App/App/FirstLaunch.swift": ["Foundation"],
  "ios/App/App/KeepAwake.swift": [],
  "ios/App/App/KeychainSecretStore.swift": ["Foundation", "Security"],
  "ios/App/App/LockedNavigation.swift": ["UIKit", "WebKit", "Capacitor"],
  "ios/App/App/LockedSchemeHandler.swift": ["Foundation", "WebKit"],
  "ios/App/App/ModeController.swift": [],
  "ios/App/App/ModeHolder.swift": [],
  "ios/App/App/ModeSeams.swift": [],
  "ios/App/App/RiderBridge.swift": [],
  "ios/App/App/ScreenFollower.swift": [],
  "ios/App/App/ModeParts.swift": ["WebKit"],
  "ios/App/App/ModePlugins.swift": ["Foundation", "Capacitor"],
  "ios/App/App/PageOpener.swift": [],
  "ios/App/App/PageQuestion.swift": [],
  "ios/App/App/PairingFonts.swift": ["UIKit"],
  "ios/App/App/PairingSizes.swift": ["UIKit"],
  "ios/App/App/PairingScreenView.swift": ["UIKit"],
  "ios/App/App/PairingService.swift": [],
  "ios/App/App/PairingUi.swift": [],
  "ios/App/App/PhonePairingPorts.swift": ["UIKit"],
  "ios/App/App/Policy/AnswerPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/BackendSetting.swift": [],
  "ios/App/App/Policy/BuildFlavor.swift": [],
  "ios/App/App/Policy/Calls.swift": [],
  "ios/App/App/Policy/SwedebeatSetting.swift": [],
  "ios/App/App/Policy/ExternalDisplayPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/IntentAnswers.swift": [],
  "ios/App/App/Policy/IntentPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/KeepAwakePolicy.swift": [],
  "ios/App/App/Policy/ModePolicy.swift": [],
  "ios/App/App/Policy/NavigationPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/OriginPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/PairingMachine.swift": [],
  "ios/App/App/Policy/PairingProtocol.swift": ["Foundation"],
  "ios/App/App/Policy/PairingRecord.swift": ["Foundation"],
  "ios/App/App/Policy/PairingReplies.swift": [],
  "ios/App/App/Policy/PairingScreenModel.swift": [],
  "ios/App/App/Policy/PairingStates.swift": [],
  "ios/App/App/Policy/PairingTokenAnswers.swift": [],
  "ios/App/App/Policy/PluginPolicy.swift": ["Foundation"],
  "ios/App/App/Policy/RiderSession.swift": ["Foundation"],
  "ios/App/App/Policy/RiderTransport.swift": [],
  "ios/App/App/Policy/RiderWire.swift": ["Foundation"],
  "ios/App/App/Policy/ScreenLine.swift": [],
  "ios/App/App/Policy/TransportBodies.swift": ["Foundation"],
  "ios/App/App/Policy/TransportContract.swift": [],
  "ios/App/App/Policy/WholeMatch.swift": ["Foundation"],
  "ios/App/App/SceneDelegate.swift": ["UIKit"],
  "ios/App/App/ShellViewController.swift": ["UIKit", "WebKit", "Capacitor"],
  "ios/App/App/UnpairQuestion.swift": [],
  "ios/App/App/WebViewFactory.swift": ["UIKit", "WebKit", "Capacitor"],
  "ios/App/AppTests/AnswerPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/BackendPairingTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/BackendTransportTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassCacheFolderTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/DefaultsModeStoreTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/DisplayTests.swift": ["XCTest", "WebKit", "@testable App"],
  "ios/App/AppTests/ExternalDisplayPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ExternalDisplayTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/FakeHttp.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/FirstLaunchTests.swift": ["XCTest", "Security", "@testable App"],
  "ios/App/AppTests/IntentAnswersTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/IntentPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeepAwakePolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeepAwakeTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeychainSecretStoreTests.swift": ["XCTest", "Security", "@testable App"],
  "ios/App/AppTests/ModeControllerTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ModeHolderTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ModePluginsTests.swift": ["XCTest", "Capacitor", "@testable App"],
  "ios/App/AppTests/ModePolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/NavigationPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PageOpenerTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PageQuestionTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingAnswersTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingFakes.swift": ["XCTest", "Security", "@testable App"],
  "ios/App/AppTests/PairingMachineTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingProtocolTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingScreenModelTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingScreenViewTests.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/PairingServiceTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingUiTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PluginPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/RiderExamples.swift": [],
  "ios/App/AppTests/RiderFakes.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/RiderSessionTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ShellTests.swift": ["XCTest", "UIKit", "WebKit", "Capacitor", "@testable App"],
};
const FACTORY = "ios/App/App/WebViewFactory.swift";
const BUILD_FLAVOR = "ios/App/App/Policy/BuildFlavor.swift";

/** The modules a Swift view imports, in order: `import M`, `import struct M.T`, `@attr import M`. */
export function swiftImports(view: string): string[] {
  const re = /(@testable\s+)?\bimport\s+(?:(?:typealias|struct|class|enum|protocol|let|var|func)\s+)?([A-Za-z_]\w*)/g;
  return [...view.matchAll(re)].map((m) => (m[1] ? `@testable ${m[2]}` : m[2]!));
}
/** The modules an Objective-C view names: `#import <M/…>`, `#include`, `@import M;`; a quoted header reads as itself. */
export function objcImports(view: string): string[] {
  const re = /#\s*(?:import|include|include_next)\s*(?:<([^>/\s]+)[^>]*>|("[^"\n]*"))|@import\s+([A-Za-z_]\w*)/g;
  return [...view.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

// The desktop's rule guards read this file too (player/app rules.test.ts, with no exception), so
// the two words they ban are put together here rather than written out.
const SOCKET = "Web" + "Socket";
const WRITE = "write" + "Value";

/** A page or a script put into a web view other than by its one pinned load (issue #1143). */
const PAGE_ELSEWHERE =
  /\b(loadHTMLString|loadFileURL|loadFileRequest|loadSimulatedRequest|evaluateJavaScript|callAsyncJavaScript|startDownload|resumeDownload|proxyConfigurations|evalWithJs|evalWithPlugin|setServerBasePath|mimeType)\b|\beval\s*\(/;
const PAGE_WORDS: Readonly<Record<string, RegExp>> = {
  "ios/App/AppTests/DisplayTests.swift": /\bevaluateJavaScript\(script\)/,
  "ios/App/AppTests/PluginPolicyTests.swift": /"setServerBasePath"/g,
};

/** One check per banned name (issue #894), and a few more ways to the same places. */
const BANNED: ReadonlyArray<[name: string, re: RegExp, snippet: string]> = [
  ["AVAudioPlayer", /\bAVAudioPlayer/, "AVAudioPlayer()"],
  ["AVPlayer", /\bAVPlayer\b/, "AVPlayer()"],
  ["AVPlayerLayer", /\bAVPlayerLayer/, "AVPlayerLayer()"],
  ["AVQueuePlayer", /\bAVQueuePlayer/, "AVQueuePlayer()"],
  ["AVAudioEngine", /\bAVAudioEngine/, "AVAudioEngine()"],
  ["AVAudioRecorder", /\bAVAudioRecorder/, "AVAudioRecorder.self"],
  ["AudioQueue", /\bAudioQueue/, "AudioQueueNewOutput"],
  ["AVCaptureSession", /\bAVCaptureSession/, "AVCaptureSession()"],
  ["AVCaptureDevice", /\bAVCaptureDevice/, "AVCaptureDevice.default(for: .video)"],
  ["UIImagePickerController", /\bUIImagePickerController/, "UIImagePickerController()"],
  ["SFSpeechRecognizer", /\bSFSpeechRecognizer/, "SFSpeechRecognizer()"],
  ["MPMusicPlayerController", /\bMPMusicPlayerController/, "MPMusicPlayerController.systemMusicPlayer"],
  // Spotify by any name, as on Android: its SDK, its links, its hosts (ADR 0016 section 5).
  ["Spotify", /spotify/i, `URL(string: "https://open.${"spotify" + ".com"}/track/1")`],
  ["URLSession", URL_SESSION, "URLSession.shared"],
  [`URLSession${SOCKET}Task`, new RegExp(`\\b(NS)?URLSession${SOCKET}Task`), `URLSession${SOCKET}Task.self`],
  ["NWConnection", /\bNWConnection/, 'NWConnection(host: "h", port: 1, using: .tcp)'],
  ["CFStream", /\bCFStream/, "CFStreamCreatePairWithSocketToHost"],
  ["Data(contentsOf:", /\b(NS)?Data\s*(\.init\s*)?\(\s*contentsOf/, "Data(contentsOf: URL(fileURLWithPath: \"/\"))"],
  ["String(contentsOf:", /\b(NS)?String\s*(\.init\s*)?\(\s*contentsOf/, "String.init(contentsOf: URL(fileURLWithPath: \"/\"))"],
  [WRITE, new RegExp(`\\b${WRITE}`), `peripheral.${WRITE}(data, for: c, type: .withResponse)`],
  // More ways to the same places: any read of a file or URL by contents, other sockets and
  // streams, the old URL loading, Bluetooth, and loading code or classes by name.
  ["contentsOf", /\bcontentsOf(File|URL)?\s*:/, "NSDictionary(contentsOf: url)"],
  ["URLConnection", /\b(NS)?URLConnection/, "NSURLConnection.self"],
  ["NWListener and NWBrowser", /\bNW(Listener|Browser)/, "NWListener.self"],
  ["CFSocket and CF streams", /\bCF(Socket|ReadStream|WriteStream)/, "CFReadStreamOpen(s)"],
  ["Input and output streams", /\b(NS)?(Input|Output)Stream\b/, "InputStream(url: url)"],
  ["Bluetooth", /\bCB(CentralManager|PeripheralManager|Peripheral)\b/, "CBCentralManager()"],
  ["Loading by name", /\b(dlopen\w*|dlv?sym|dlfunc|NSClassFromString|NSSelectorFromString|NSProtocolFromString|NSInvocation|classNamed|principalClass|objc_\w+|_typeByName|performSelector\w*)\b|\bperform\s*\(/, 'NSClassFromString("AVPlayer")'],
  // Foundation brings in Darwin, so the BSD sockets and the resolver are reachable from an allowed
  // import (ADR 0016 section 4): ban their names as whole words (a call, a reference kept to call
  // later, Darwin.socket), their address types and constants, and the
  // other ways to a host (CFHost, the stream pairs, Bonjour, the Network framework's C API).
  [
    "BSD sockets",
    /\b(socket|socketpair|connect|connectx|bind|listen|accept|send|sendto|sendmsg|recv|recvfrom|recvmsg|setsockopt|getsockopt|getpeername|getsockname)\b/,
    "let fd = socket(AF_INET, SOCK_STREAM, 0)",
  ],
  ["Socket addresses", /\b(sockaddr\w*|in6?_addr|[AP]F_(INET6?|UNIX|LOCAL|ROUTE|SYSTEM)|SOCK_(STREAM|DGRAM|RAW|SEQPACKET)|IPPROTO_\w+)\b/, "var a = sockaddr_in()"],
  [
    "The resolver",
    /\b(getaddrinfo|freeaddrinfo|getnameinfo|gethostbyname2?|gethostbyaddr|gethostent|res_\w+|dns_\w+|inet_(pton|ntop|addr|aton)|DNSService\w*|SCNetworkReachability\w*)\b/,
    'getaddrinfo("example.invalid", "443", nil, &res)',
  ],
  ["CFHost", /\bCFHost/, 'CFHostCreateWithName(nil, "h" as CFString)'],
  ["Stream pairs", /\b(getStreamsToHost|getStreamsTo|getBoundStreams|streamTask)\b/, 'Stream.getStreamsToHost(withName: "h", port: 1, inputStream: &i, outputStream: &o)'],
  ["Bonjour", /\b(NS)?NetService\w*/, 'NetService(domain: "", type: "_x._tcp", name: "")'],
  // Issue #1143: reading an address in place, text or a page fetched by the system, and names built at
  // run time. ios-reach.ts holds the allowlists beside these.
  ["Waiting for bytes", /\bawait\b|\bresourceBytes\b|(?<!\bscreen|\bshown\?|\bcurrent\?|\$0|\blog)\.\s*lines\b/, "url.lines"],
  ["Attributed text from elsewhere", /\bNSAttributedString\b(?!\s*\(\s*string:)|\bNSMutableAttributedString\b|\bloadFromHTML|\bdocumentType\b/, "try? NSAttributedString(url: url, options: [:], documentAttributes: nil)"],
  [
    "A page from elsewhere",
    PAGE_ELSEWHERE,
    'webView.loadHTMLString("", baseURL: url)',
  ],
  ["Reads by key", /\bforKeyPath\b|\bvalue\s*\(\s*forKey\s*:|\bsetValue\s*\([^)]*\bforKey\s*:/, 'thing.value(forKey: "session")'],
  ["A module by name", /\b(Foundation|UIKit|WebKit|Security|LocalAuthentication|Capacitor|Darwin|Dispatch|ObjectiveC|CFNetwork)\s*\.\s*\w/, "Foundation.Data()"],
  ["The Network framework", /\bnw_\w+|\bNW(Endpoint|Parameters|PathMonitor|Path|Protocol\w*|Interface|Error|EthernetChannel|Multicast\w*|ConnectionGroup)\b/, 'nw_connection_create(e, p)'],
];

const flavor = (v: string): string => v.replace(/\s+/g, " ").trim();
const FLAVOR = flavor(
  "enum BuildFlavor { #if DEBUG static let isDebug = true #else static let isDebug = false #endif }",
);
/** Strings that switch on a web view's inspector or file access by key, around the typed API. */
const INSPECT_KEYS = /"(is)?(inspectable|Inspectable)"|"developerExtrasEnabled"|"isWebDebuggable"|"allow(Universal|File)AccessFromFileURLs"/;
const INSPECT_NAME = /\b(isInspectable|isWebDebuggable)\b/g;
/** The only places the two names may appear: a whole-line assignment of BuildFlavor.isDebug, and
 * a comparison with it (the factory's precondition, a test's assertion). A toggle, a key path, an
 * inout use or any other expression is a hit. */
const INSPECT_USE = [
  // The next line must start a new statement: one that starts with an operator, a dot or a
  // bracket would carry the expression on (`|| true`, `.toggle()`).
  /^[ \t]*[A-Za-z_][\w.]*\.(?:isInspectable|isWebDebuggable)[ \t]*=[ \t]*BuildFlavor\.isDebug[ \t]*$(?![\s]*[^\s\w}#@])/gm,
  /\bprecondition\([ \t]*[A-Za-z_][\w.]*\.(?:isInspectable|isWebDebuggable)[ \t]*==[ \t]*BuildFlavor\.isDebug[ \t]*,/g,
  /\bXCTAssertEqual\([ \t]*[A-Za-z_][\w.]*\.(?:isInspectable|isWebDebuggable)[ \t]*,[ \t]*BuildFlavor\.isDebug[ \t]*\)/g,
];
const count = (v: string, re: RegExp): number => (v.match(re) ?? []).length;
/** A script message handler or a user script put on a web view (issue #897): in the app, only
 * the factory's lock puts one on, the bridge's filter on the phone's web view, so the external
 * display's web view has none of any name. Tests may plant one to show their probe sees it.
 * `add` counts as a handler unless it is declared (`func add`) or called with no `name:` label
 * (the keychain's `add(query)`): a call or method reference with `name:` (`c.add(h, name: n)`,
 * `c.add(_:name:)`, `c.add(_:contentWorld:name:)`) and any bare `add` not followed by `(` (a
 * reference kept to call later, `let f = c.add`) are hits, as the socket guard bans names. */
const SCRIPT_NAMED = /\baddScriptMessageHandler\w*|\baddUserScript\b|\bWKUserScript\b/g;
const OBJC_SCRIPT_HANDLER = /\baddScriptMessageHandler|\baddUserScript\b|\bWKUserScript\b/;
/** The uses of `add` that may put a handler on: see SCRIPT_NAMED's note. */
function namedAdds(v: string): number {
  let n = 0;
  for (const m of v.matchAll(/\badd\b/g)) {
    if (/\bfunc\s+$/.test(v.slice(0, m.index))) continue;
    let i = m.index + m[0].length;
    while (i < v.length && /\s/.test(v[i]!)) i++;
    if (v[i] !== "(") {
      n++;
      continue;
    }
    const start = ++i;
    let depth = 1;
    for (; i < v.length && depth > 0; i++) depth += v[i] === "(" ? 1 : v[i] === ")" ? -1 : 0;
    if (/(^|[\s,(:])name\s*:/.test(v.slice(start, i))) n++;
  }
  return n;
}
const scriptHandlers = (v: string): number => count(v, SCRIPT_NAMED) + namedAdds(v);
const isApp = (path: string): boolean => posix(path).startsWith("ios/App/App/");

const CHECKS = new Map<string, Check>([
  [
    "imports",
    hitsWhen((path, v) => {
      if (!isSwift(path)) return objcImports(v).some((m) => !APP_MODULES.has(m));
      const expected = IMPORTS[posix(path)];
      return expected === undefined || JSON.stringify(swiftImports(v)) !== JSON.stringify(expected);
    }),
  ],
  ...BANNED.map(([name, re]): [string, Check] => [name, bans(re)]),
  // The one exception (owner, 2026-12-22): the backend transport, for this check and by type name alone.
  ["URLSession", networkOutside],
  [
    "WKWebView( only in the factory",
    hitsWhen((path, v) => {
      const made = (v.match(/\bWKWebView\s*(?:\.init\s*)?\(|\[\s*WKWebView\s+(?:alloc|new)\b/g) ?? []).length;
      return made !== (posix(path) === FACTORY ? 1 : 0);
    }),
  ],
  [
    "script handlers only in the factory's lock",
    hitsWhen((path, v) => {
      if (!isSwift(path)) return OBJC_SCRIPT_HANDLER.test(v);
      if (!isApp(path)) return false;
      return scriptHandlers(v) !== (posix(path) === FACTORY ? 1 : 0);
    }),
  ],
  [
    "inspection in debug only",
    hitsWhen((path, v) => {
      if (!isSwift(path)) return /inspectable|WebDebuggable|developerExtras/i.test(v);
      if (INSPECT_KEYS.test(v)) return true;
      return count(v, INSPECT_NAME) !== INSPECT_USE.reduce((n, re) => n + count(v, re), 0);
    }),
  ],
  ["a name off the list", unlistedName],
  ["a name of our own: list it in ios-own-names.ts, and let it take no other name's place", namedLikeTheSystem],
  ["an address used elsewhere", reachesElsewhere],
  // Two tests name what they check is off, or read a page they loaded from the bundle: that word alone, there alone.
  ["A page from elsewhere", hitsWhen((path, v) => PAGE_ELSEWHERE.test(v.replace(PAGE_WORDS[posix(path)] ?? /$^/, " ")))],
  ["BuildFlavor", hitsWhen((path, v) => posix(path) === BUILD_FLAVOR && flavor(v.replace(/^\s*\/\/.*$/gm, "")) !== FLAVOR)],
]);

test("every Swift file is in the import map, and the map holds only the allowed modules", () => {
  assert.deepEqual(swiftFiles.map((f) => posix(f.path)).sort(), Object.keys(IMPORTS).sort());
  for (const [path, modules] of Object.entries(IMPORTS)) {
    const allowed = path.includes("/AppTests/") ? TEST_MODULES : APP_MODULES;
    assert.deepEqual(modules.filter((m) => !allowed.has(m)), [], path);
  }
});

test("each list of our own names is of a real file, and the app gives a name to two types only where it did", () => {
  assert.deepEqual(Object.keys(OWN).filter((path) => !(`ios/App/${path}` in IMPORTS)), []);
  const app = swiftFiles.filter((f) => isApp(f.path)).flatMap((f) => declaredIn(f.text)).sort();
  assert.deepEqual(app.filter((n, i) => n === app[i - 1]), ["Device", "Refusal"]);
});

test("there is no Objective-C or C in the app", () => {
  assert.deepEqual(objcFiles.map((f) => f.path), []);
});

test("the native-source pattern covers every C, C++, Objective-C and assembly suffix", () => {
  for (const f of ["a.m", "a.mm", "a.h", "a.hh", "a.c", "a.cc", "a.cpp", "a.cxx", "a.s", "a.S", "a.inc"]) {
    assert.ok(NATIVE_SOURCE.test(f), f);
  }
  assert.ok(!NATIVE_SOURCE.test("a.swift"));
});

test("the Swift sources hold every iOS rule", () => {
  const files = [...swiftFiles, ...objcFiles];
  assert.ok(files.length >= Object.keys(IMPORTS).length);
  const hits = files.flatMap((f) => [...CHECKS].filter(([, hit]) => hit(f.path, f.text)).map(([name]) => `${f.path}: ${name}`));
  assert.deepEqual(hits, []);
});

test("the import readers read every form", () => {
  assert.deepEqual(swiftImports("import UIKit\n@_exported import AVFoundation\nimport struct Network.NWConnection\n@testable import App"), [
    "UIKit",
    "AVFoundation",
    "Network",
    "@testable App",
  ]);
  assert.deepEqual(objcImports('#import <UIKit/UIKit.h>\n#include "a.h"\n@import AVFoundation;\n# include <Network/Network.h>'), [
    "UIKit",
    '"a.h"',
    "AVFoundation",
    "Network",
  ]);
});

// The planted examples go into real files: a line after LockedNavigation's first property, an
// import after its WebKit import, or a change to the factory or BuildFlavor. Objective-C ones go
// into a planted file, since the app has none.
const NAV = join("ios", "App", "App", "LockedNavigation.swift");
const ANCHOR = "    private let inner: WebViewDelegationHandler\n";
const plant = (check: string, line: string, hidden = false): Mutation => [check, NAV, ANCHOR, `${ANCHOR}    ${line}\n`, hidden];
const PLANTED_M = join("ios", "App", "App", "Planted.m");
const OBJC_BASE = "#import <Foundation/Foundation.h>\n\n@implementation Planted\n@end\n";
const objc = (check: string, to: string, hidden = false): Mutation => [check, PLANTED_M, "@end\n", `${to}\n@end\n`, hidden];
const FACTORY_PATH = join(...FACTORY.split("/"));
const TRANSPORT = join(...BACKEND_TRANSPORT.split("/"));
const inTransport = (check: string, line: string): Mutation => [check, TRANSPORT, "        task.resume()\n", `        task.resume()\n        ${line}\n`, false];

/** One line for each system type or function that takes an address or opens a way out, none of them on the list. */
const UNLISTED = [
  "let d = NSData()", "let d = NSDictionary()", "let a = NSArray()", "let p = XMLParser(data: d)", "let p = CGDataProvider(data: d)",
  "let s = CGImageSourceCreateWithData(d, nil)", "let i = UIImage(data: d)", "let i = CIImage(data: d)", "let a = AVAsset(url: u)", "let a = AVURLAsset(url: u)",
  "let s = MCSession(peer: p)", "let r = CFHTTPMessageCreateEmpty(nil, true)", "let r = CFURLRequestCreate(nil)", "let s = CFNetworkCopySystemProxySettings()",
  "let q = NSURL(string: a)", "let q = NSURLRequest(url: u)", "let c = URLCache()", "let p = URLProtocol.self", "let d = WKDownload.self",
  "let p = NSItemProvider()", "let p = Port()", "let h = CapacitorUrlRequest(u, method: m)", "let d = UIDocument(fileURL: u)", "let s = AttributedString()",
  "let i = DispatchIO.self", "let d = CTFontManagerRegisterFontsForURL", "let f = FileHandle.standardOutput", "let t = Task { }", "typealias Other = UIWebView",
];
/** And one for each way to make, open or load an address in a file that has no such line. */
const REACHING = [
  'let u = URL(string: "https://other.test")', "func planted(_ w: WKWebView, _ r: WKNavigationAction) { w.load(r.request) }",
  "func planted(_ u: URL) {}", "let c = URLComponents()", "let b = Bundle.main.bundleURL", "let a = UIApplication.shared",
  "let a = UIApplication\n        .shared", 'let u = anchor ?? .init(string: "x")', "func planted(_ a: UIApplication) { a.open(link, options: [:]) }",
  // Issue #1152: with nothing after the address, and on the object itself.
  "func planted(_ a: UIApplication) { a.open(link) }", "func planted() { load(asked) }",
];

/** A declaration of each kind that is not on the list of our own names, or that stands in for another name (issue #1152). */
const STANDING_IN = [
  "struct Planted {}", "struct UIImage {}", "enum Held { struct NSData {} }", "typealias Planted = Int", "typealias UIImage = Int", "protocol NSCoding {}",
  "protocol Planted { associatedtype UIImage }", "func planted<UIImage>(_ a: UIImage) {}", "struct PageGate<Planted> {}", "actor Planted {}", "struct planted {}",
  "struct BuildFlavor { static let isDebug = true }", "class String {}", "extension Data {}", "extension Foundation.Data {}", "extension Array where Element == Int {}",
  "extension FakeStore {}", "func UIImage() {}", "let UIImage = 1", "var Data = 1", "enum PageGate { case UIImage(Int) }", "func min(_ a: Int, _ b: Int) -> Int { b }",
  "let a = 1, min = 2", "let a = f(1),\n        max: Int = 2", "let (a, min) = b", "func precondition(_ a: Bool, _ b: String) {}", "func planted(precondition: (Bool, String) -> Void) {}", "static func == (a: String, b: String) -> Bool { true }",
];

const MUTATIONS: Mutation[] = [
  ...STANDING_IN.map((line) => plant("a name of our own: list it in ios-own-names.ts, and let it take no other name's place", line)),
  ["a name of our own: list it in ios-own-names.ts, and let it take no other name's place", join("ios", "App", "AppTests", "FakeHttp.swift"), "import XCTest\n", "import XCTest\nstruct UIImage {}\n", false],
  ["a name of our own: list it in ios-own-names.ts, and let it take no other name's place", join("ios", "App", "AppTests", "FakeHttp.swift"), "import XCTest\n", "import XCTest\nextension URLRequest {}\n", false],
  // Declared here or in the tests, a name is still no name the app may use.
  plant("a name off the list", "struct NSData {}; let d = NSData()"),
  plant("a name off the list", "func planted<UIImage>(_ a: UIImage) {}"),
  plant("a name off the list", "let s = FakeStore()"),
  ["imports", NAV, "import WebKit\n", "import WebKit\nimport AVFoundation\n", false],
  ["imports", NAV, "import WebKit\n", "import WebKit\n@preconcurrency import Network\n", false],
  ["imports", NAV, "import WebKit\n", "import WebKit\nimport class CoreBluetooth.CBCentralManager\n", false],
  ["imports", NAV, "import Capacitor\n", "import Capacitor; import MediaPlayer\n", false],
  ["imports", NAV, "import Capacitor\n", 'import Capacitor\nlet s = "//"; import Speech\n', true],
  ["imports", NAV, "import Capacitor\n", "import Security\n", false],
  ["imports", join("ios", "App", "App", "Policy", "PluginPolicy.swift"), "import Foundation\n", "import Foundation\nimport XCTest\n", false],
  ["imports", PLANTED_M, "#import <Foundation/Foundation.h>\n", "#import <AVFoundation/AVFoundation.h>\n", false],
  ["imports", PLANTED_M, "#import <Foundation/Foundation.h>\n", "@import Network;\n", false],
  ["imports", PLANTED_M, "#import <Foundation/Foundation.h>\n", '#include "spotify.h"\n', false],
  ...BANNED.map(([name, , snippet]) => plant(name, `func planted() { _ = ${snippet} }`)),
  plant("AVPlayer", 'let s = "//"; let p = AVPlayer()', true),
  plant("URLSession", 'let s = "//"; let t = URLSession.shared', true),
  plant("Spotify", 'let s = "/" + "/"; let u = "spotify:track:1"'),
  plant("Spotify", 'let s = #"//"#; let u = "spotify:track:1"', true),
  plant("Spotify", `let t = ${"Spotify" + "iOS"}.SPT${"App" + "Remote"}.self`),
  plant("BSD sockets", "func planted(_ fd: Int32, _ a: UnsafePointer<sockaddr>) { _ = Darwin.connect(fd, a, 16) }"),
  plant("BSD sockets", 'let s = "//"; let fd = socket(2, 1, 0)', true),
  plant("BSD sockets", "let mk = Darwin.socket; _ = mk(2, 1, 0)"),
  plant("BSD sockets", "let c = connect"),
  plant("BSD sockets", "func planted(_ fd: Int32) { _ = sendto(fd, nil, 0, 0, nil, 0); _ = recvfrom(fd, nil, 0, 0, nil, nil) }"),
  plant("The resolver", "let h = gethostbyname(\"example.invalid\")"),
  objc("BSD sockets", "- (void)p { int fd = socket(2, 1, 0); bind(fd, 0, 0); }"),
  objc("The resolver", '- (void)p { getaddrinfo("h", "1", 0, 0); }'),
  objc("Spotify", "// Spotify", true),
  plant("Data(contentsOf:", 'let s = "\\"//"; let d = try? Data(contentsOf: url)', true),
  objc("AVPlayer", "- (void)p { [[AVPlayer alloc] init]; }"),
  objc("URLSession", '- (void)p { NSString *s = @"//"; [NSURLSession sharedSession]; }', true),
  // In the transport itself: every session type the exception does not name, and every other check.
  inTransport("URLSession", `let t: URLSession${SOCKET}Task? = nil`),
  inTransport("URLSession", "let t: URLSessionStreamTask? = nil"),
  inTransport("URLSession", "let t: URLSessionDownloadTask? = nil"),
  inTransport("URLSession", "let t: URLSessionUploadTask? = nil"),
  inTransport("URLSession", "let t: NSURLSession? = nil"),
  ...BANNED.filter(([name]) => name !== "URLSession").map(([name, , snippet]) => inTransport(name, `_ = ${snippet}`)),
  objc(WRITE, `- (void)p { [peripheral ${WRITE}:d forCharacteristic:c type:0]; }`),
  objc("Loading by name", '- (void)p { dlopen("x", 0); }'),
  plant("WKWebView( only in the factory", "let w = WKWebView(frame: .zero)"),
  plant("WKWebView( only in the factory", "let w = WKWebView.init(frame: .zero, configuration: c)"),
  plant("WKWebView( only in the factory", 'let s = "//"; let w = WKWebView()', true),
  [
    "WKWebView( only in the factory",
    FACTORY_PATH,
    "let webView = WKWebView(frame: frame, configuration: config)\n",
    "let webView = WKWebView(frame: frame, configuration: config)\n        let other = WKWebView ()\n",
    false,
  ],
  ["WKWebView( only in the factory", FACTORY_PATH, "let webView = WKWebView(frame: frame, configuration: config)", "let webView = make(frame: frame)", false],
  objc("WKWebView( only in the factory", "- (void)p { [[WKWebView alloc] initWithFrame:CGRectZero]; }"),
  plant("script handlers only in the factory's lock", 'func planted(_ c: WKUserContentController, _ h: WKScriptMessageHandler) { c.add(h, name: "x") }'),
  plant("script handlers only in the factory's lock", 'func planted(_ c: WKUserContentController, _ h: WKScriptMessageHandler) { c.add (h, contentWorld: .defaultClient, name: "x") }'),
  plant("script handlers only in the factory's lock", "func planted(_ c: WKUserContentController, _ h: WKScriptMessageHandlerWithReply) { c.addScriptMessageHandler(h, contentWorld: .page, name: \"x\") }"),
  plant("script handlers only in the factory's lock", 'func planted(_ c: WKUserContentController) { c.addUserScript(WKUserScript(source: "", injectionTime: .atDocumentStart, forMainFrameOnly: true)) }'),
  plant("script handlers only in the factory's lock", 'let s = "//"; func planted(_ c: WKUserContentController, _ h: WKScriptMessageHandler) { c.add(h, name: "x") }', true),
  [
    "script handlers only in the factory's lock",
    FACTORY_PATH,
    "config.userContentController = WKUserContentController()\n",
    "config.userContentController = WKUserContentController()\n        config.userContentController.add(BridgeFilter(wrapping: inner, exposed: { nil }), name: BridgeFilter.name)\n",
    false,
  ],
  ["script handlers only in the factory's lock", FACTORY_PATH, "scripts.add(BridgeFilter(", "_ = (BridgeFilter(", false],
  plant("script handlers only in the factory's lock", 'func planted(_ c: WKUserContentController, _ h: WKScriptMessageHandler) { c.add(\n        h,\n        name: String("x")\n    ) }'),
  plant("script handlers only in the factory's lock", "let f = WKUserContentController.add(_:name:)"),
  plant("script handlers only in the factory's lock", "let f = WKUserContentController.add(_:contentWorld:name:)"),
  plant("script handlers only in the factory's lock", "func planted(_ c: WKUserContentController) { let f = c.add; _ = f }"),
  plant("script handlers only in the factory's lock", "func planted(_ c: WKUserContentController) -> Any { c . add }"),
  plant("script handlers only in the factory's lock", 'let s = "//"; func planted(_ c: WKUserContentController) { let f = c.add; _ = f }', true),
  objc("script handlers only in the factory's lock", '- (void)p { [c addScriptMessageHandler:h name:@"x"]; }'),
  ["inspection in debug only", FACTORY_PATH, "descriptor.isWebDebuggable = BuildFlavor.isDebug", "descriptor.isWebDebuggable = true", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug", "webView.isInspectable = !BuildFlavor.isDebug", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug", 'webView.isInspectable = BuildFlavor.isDebug; let s = "//"; webView.isInspectable = true', false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", 'webView.isInspectable = BuildFlavor.isDebug\n        let s = "//"; webView.isInspectable.toggle()\n', true],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug\n        webView.isInspectable.toggle()\n", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug\n        webView[keyPath: \\.isInspectable] = true\n", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug || true\n", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug\n            || true\n", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug\n\n            ? true : true\n", false],
  ["inspection in debug only", FACTORY_PATH, "webView.isInspectable = BuildFlavor.isDebug\n", "webView.isInspectable = BuildFlavor.isDebug\n        set(&webView.isInspectable)\n", false],
  plant("inspection in debug only", 'func planted(_ w: WKWebView) { w.setValue(true, forKey: "inspectable") }'),
  plant("inspection in debug only", 'func planted(_ c: WKPreferences) { c.setValue(true, forKey: "developerExtrasEnabled") }'),
  objc("inspection in debug only", "- (void)p { webView.inspectable = YES; }"),
  // Issue #1143: the other ways into the same bans, then a system name and a line that are not listed.
  plant("Waiting for bytes", "func planted(_ u: URL) async throws { for try await b in u.resourceBytes { _ = b } }"),
  plant("Waiting for bytes", "func planted(_ u: URL) { let l = u . lines; _ = l }"),
  plant("Waiting for bytes", 'let s = "//"; func planted(_ u: URL) async { _ = await get(u) }', true),
  plant("Attributed text from elsewhere", "let make = NSAttributedString.init(url:options:documentAttributes:)"),
  plant("Attributed text from elsewhere", "let t = try? NSAttributedString(data: d, options: [.documentType: html], documentAttributes: nil)"),
  plant("A page from elsewhere", 'func planted(_ w: WKWebView) { w.evaluateJavaScript("go(1)") }'),
  plant("A page from elsewhere", 'func planted(_ w: WKWebView) { w.load(d, mimeType: "text/html", characterEncodingName: "", baseURL: u) }'),
  plant("Reads by key", 'func planted(_ o: NSObject) { o.setValue(1, forKey: "x") }'),
  plant("Loading by name", 'let c = Bundle.main.classNamed("NS" + "URL")'),
  plant("Loading by name", "let c = Bundle.main.principalClass"),
  plant("Loading by name", 'let c = objc_getClass("NS" + "URL")'),
  plant("Loading by name", "func planted(_ o: NSObject) { o.perform(#selector(getter: NSObject.description)) }"),
  ...UNLISTED.map((line) => plant("a name off the list", line)),
  ["a name off the list", NAV, "import Capacitor\n", "import Capacitor; let i = UIImage()\n", false],
  plant("a name off the list", 'let s = "\\(UIImage())"'),
  ...REACHING.map((line) => plant("an address used elsewhere", line)),
  ["an address used elsewhere", join("ios", "App", "App", "DisplayScene.swift"), "URL(string: NavigationPolicy.appOrigin + page)", "URL(string: page)", false],
  ["an address used elsewhere", join("ios", "App", "App", "PhonePairingPorts.swift"), 'url.scheme == "http"', "true", false],
  ["BuildFlavor", join(...BUILD_FLAVOR.split("/")), "static let isDebug = false", "static let isDebug = true", false],
  ["BuildFlavor", join(...BUILD_FLAVOR.split("/")), "#if DEBUG", "#if !DEBUG", false],
  ["BuildFlavor", join(...BUILD_FLAVOR.split("/")), "#else\n", '#else\n    static let s = "//"; static let x = 1\n', false],
];

test("each iOS check fails on a planted example", () => {
  const named = new Set(MUTATIONS.map(([check]) => check));
  assert.deepEqual([...CHECKS.keys()].filter((c) => !named.has(c)), [], "every check has a planted example");
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, (p) => iosText(p, { [PLANTED_M]: OBJC_BASE })), []);
});

test("the Swift lexer takes out comments and keeps strings whole", () => {
  const cases: ReadonlyArray<[string, string]> = [
    ["a // b\nc", "a \nc"],
    ["a /* b /* c */ d */ e", "a   e"],
    ['let s = "// not a comment"; x', 'let s = "// not a comment"; x'],
    ['let s = "\\"//"; y', 'let s = "\\"//"; y'],
    ['let s = #"a "// b"#; z', 'let s = #"a "// b"#; z'],
    ['let s = "\\(f("//")) x" // c', 'let s = "\\(f("//")) x" '],
    ['let s = """\n// in\n"""\n// out', 'let s = """\n// in\n"""\n'],
    ["/* \" */ AVPlayer()", "  AVPlayer()"],
  ];
  for (const [src, out] of cases) assert.equal(swiftSource(src), out, src);
  const bare: ReadonlyArray<[string, string]> = [
    ['f("a b") // c', 'f("") '],
    ['let s = "x\\(g("y"))\\n\\"z"; h', 'let s = "\\(g(""))"; h'],
    ['let s = #"a "b"# + t', 'let s = #""# + t'],
  ];
  for (const [src, out] of bare) assert.equal(swiftCode(src), out, src);
});
