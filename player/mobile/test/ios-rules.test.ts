// The rule guards over the iOS app's Swift and Objective-C (issue #894, ADR 0016 sections 2 and 8):
// a per-file import allowlist, the banned names (no player or recorder, no camera, no speech, no
// Spotify, no network, no file reads, no Bluetooth writes), the one web view factory, script handlers only in its lock, and web view
// inspection in a debug build only. Each check is shown to fail on a planted example.
import assert from "node:assert/strict";
import { join, sep } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { BACKEND_TRANSPORT, networkOutside, RIDER_SOCKET, socketOutside, URL_SESSION } from "./ios-transport-rules.ts";
import { bans, hitsWhen, iosText, isSwift, NATIVE_SOURCE, objcFiles, swiftFiles } from "./ios-sources.ts";
import { NAME_CHECKS } from "./ios-names.ts";
import { reachesElsewhere } from "./ios-reach.ts";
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
  "ios/App/App/RiderSocket.swift": ["Foundation"],
  "ios/App/App/ClassQueue.swift": ["Foundation"],
  "ios/App/App/ClassSync.swift": [],
  "ios/App/App/DiskFlush.swift": ["Foundation"],
  "ios/App/App/FileClassCache.swift": ["Foundation"],
  "ios/App/App/InstructorBridge.swift": [],
  "ios/App/App/InstructorIntents.swift": [],
  "ios/App/App/PageAnswers.swift": [],
  "ios/App/App/ScreenFollower.swift": [],
  "ios/App/App/ModeParts.swift": ["WebKit"],
  "ios/App/App/ModePlugins.swift": ["Foundation", "Capacitor"],
  "ios/App/App/PageOpener.swift": [],
  "ios/App/App/PageQuestion.swift": [],
  "ios/App/App/PairingFonts.swift": ["UIKit"],
  "ios/App/App/PairingFit.swift": ["UIKit"],
  "ios/App/App/PairingScreenParts.swift": ["UIKit"],
  "ios/App/App/PairingSizes.swift": ["UIKit"],
  "ios/App/App/PairingScreenView.swift": ["UIKit"],
  "ios/App/App/PairingService.swift": [],
  "ios/App/App/PairingUi.swift": [],
  "ios/App/App/OutsideBrowser.swift": ["UIKit"],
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
  "ios/App/App/Policy/LiveRiderTransport.swift": [],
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
  "ios/App/App/Policy/CanonicalJson.swift": ["Foundation"],
  "ios/App/App/Policy/ClassAnswers.swift": ["Foundation"],
  "ios/App/App/Policy/ClassCache.swift": [],
  "ios/App/App/Policy/ClassPage.swift": [],
  "ios/App/App/Policy/ClassRowFile.swift": ["Foundation"],
  "ios/App/App/Policy/ClassRows.swift": ["Foundation"],
  "ios/App/App/Policy/Sha256.swift": [],
  "ios/App/App/Policy/StrictJson.swift": ["Foundation"],
  "ios/App/App/Policy/WholeMatch.swift": ["Foundation"],
  "ios/App/App/SceneDelegate.swift": ["UIKit"],
  "ios/App/App/ShellViewController.swift": ["UIKit", "WebKit", "Capacitor"],
  "ios/App/App/SwitchingScreen.swift": ["UIKit"],
  "ios/App/App/UnlockWait.swift": ["UIKit"],
  "ios/App/App/UnpairQuestion.swift": [],
  "ios/App/App/WebGround.swift": ["UIKit"],
  "ios/App/App/WebViewFactory.swift": ["UIKit", "WebKit", "Capacitor"],
  "ios/App/AppTests/AnswerPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/BackendPairingTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/BackendTransportTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassCacheFolderTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/DefaultsModeStoreTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/DisplayTests.swift": ["XCTest", "WebKit", "@testable App"],
  "ios/App/AppTests/ClassRowFileTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/EveryClassTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ExternalDisplayPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ExternalDisplayTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/FakeHttp.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/FirstLaunchTests.swift": ["XCTest", "Security", "@testable App"],
  "ios/App/AppTests/UnlockWaitTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/IntentAnswersTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/IntentPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeepAwakePolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeepAwakeTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/KeychainSecretStoreTests.swift": ["XCTest", "Security", "@testable App"],
  "ios/App/AppTests/LiveRiderTransportTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ModeControllerTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ModeHolderTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ModeStartTests.swift": ["XCTest", "@testable App"],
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
  "ios/App/AppTests/OwnLimitTests.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/NativeTurnTests.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/TurnCase.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/TurnedWindowTests.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/PairingTextSizeTests.swift": ["XCTest", "UIKit", "Capacitor", "@testable App"],
  "ios/App/AppTests/PairingServiceTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairingUiTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/Patience.swift": [],
  "ios/App/AppTests/PluginPolicyTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/RiderExamples.swift": [],
  "ios/App/AppTests/RiderFakes.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/RiderSessionTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/AccountChangeTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/AccountIdTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/CanonicalJsonTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassAnswersTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassExamples.swift": [],
  "ios/App/AppTests/ClassFakes.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassFlushTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassQueueTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassSyncTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassWorkTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ClassWipeTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/FileClassCacheTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/IncompleteListTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/InstructorIntentsTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/PairedAgainTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ScreenGoneTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/ShellTests.swift": ["XCTest", "UIKit", "WebKit", "Capacitor", "@testable App"],
  "ios/App/AppTests/ShownListTimeTests.swift": ["XCTest", "@testable App"],
  "ios/App/AppTests/SwitchingScreenTests.swift": ["XCTest", "UIKit", "@testable App"],
  "ios/App/AppTests/WebGroundTests.swift": ["XCTest", "UIKit", "WebKit", "@testable App"],
  "ios/App/AppTests/WorkFakes.swift": ["XCTest", "@testable App"],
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
  "ios/App/AppTests/WebGroundTests.swift": /\bevaluateJavaScript\(script\)/,
  "ios/App/AppTests/PluginPolicyTests.swift": /"setServerBasePath"/g,
};

const BSD =
  /\b(socket|socketpair|connect|connectx|bind|listen|accept|send|sendto|sendmsg|recv|recvfrom|recvmsg|setsockopt|getsockopt|getpeername|getsockname)\b/;

const RUNTIME =
  /\b(class_\w+|object_\w+|method_\w+|sel_\w+|imp_\w+|ivar_\w+|property_\w+|protocol_\w+|_*dyld_\w+|dladdr|unsafeBitCast|unsafeDowncast|instanceMethod|methodSignature|instancesRespond|forwardingTarget|forwardInvocation|resolve(?:Instance|Class)Method|makeObjectsPerform|setValuesForKeys|dictionaryWithValues|mutable\w+Value|validateValue)\b|\bmethod\s*\(\s*for\b|\bforUndefinedKey\b/;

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
    BSD,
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
  // Issue #1152: the ways round these that need no name with a capital: a page or a script by another
  // member, a selector sent on, and C's own ways to a process, a file, a socket or the runtime.
  ["A page by another way", /\b(interactionState|goBack|goForward|backForwardList|reloadFromOrigin|restoreData|createWebArchiveData|initialURL)\b|\bgo\s*\(\s*to\s*:/, "webView.go(to: item)"],
  ["A script by the bridge", /\btrigger\w*JSEvent\b|\bevaluateScript\b|\bcallWithArguments\b|\binvokeMethod\b/, 'bridge.triggerWindowJSEvent(eventName: "x")'],
  ["A selector sent on", /\b(sendAction|sendEvent|canOpenURL|loadNibNamed)\b/, "app.sendAction(s, to: nil, from: nil, for: nil)"],
  ["Processes", /\b(_*syscall|rcmd\w*|rexec\w*|rresvport\w*|i?ruserok\w*|popen|pclose|system|v?fork|posix_spawn\w*|exec[lv]\w*|wordexp|ptrace|kill|killpg|daemon)\b/, 'popen("x", "r")'],
  [
    "Files in C",
    /\b(f(?:re|d|mem)?open|funopen|openat\w*|open_dprotected\w*|creat|mkd?s?temps?\w*|mmap|munmap|shm_open|mkfifo\w*|mknod\w*|f?d?opendir\w*|scandir\w*|n?ftw\w*|fts_\w+|glob|aio_\w+|sendfile|f?copyfile|f?clonefile\w*|preadv?|pwritev?|readv|writev|fread|fwrite|fgets|fgetc|getline|getdelim|readlink\w*|symlink\w*|ioctl|fcntl|dbopen|catopen)\b/,
    'fopen("x", "r")',
  ],
  ["Other ports and events in C", /\b(kqueue|kevent\w*|p?select|getifaddrs|if_\w+|bindresvport\w*|getservby\w+|xpc_\w+|mach_\w+|task_for_pid|bootstrap_\w+|notify_\w+|launch_\w+)\b|(?<!\.)\bpoll\s*\(/, "kqueue()"],
  [
    "The runtime",
    RUNTIME,
    "class_getInstanceMethod(c, s)",
  ],
  ["The Network framework", /\bnw_\w+|\bNW(Endpoint|Parameters|PathMonitor|Path|Protocol\w*|Interface|Error|EthernetChannel|Multicast\w*|ConnectionGroup)\b/, 'nw_connection_create(e, p)'],
];

/** The player API's own key for a class (issue #1133), a string and nothing else, in the three files that
 * read or fake its answers: that key alone is not the runtime's. */
const CLASS_KEY = /"class_id"/g;
const CLASS_KEY_FILES = ["ios/App/App/Policy/ClassAnswers.swift", "ios/App/AppTests/ClassAnswersTests.swift", "ios/App/AppTests/ClassFakes.swift"];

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

/** The shell is the one controller of Capacitor's, and the web view it gives is the factory's (issue #1152). */
const SHELL = "ios/App/App/ShellViewController.swift";
const SHELL_CLASS = "final class ShellViewController: CAPBridgeViewController {";
const SHELL_WEB_VIEW =
  "override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView { WebViewFactory.make(frame: frame, configuration: configuration) }";
const ownShell = (path: string, v: string): boolean => {
  if (/\bsuper\s*\.\s*(?:webView|webViewConfiguration|instanceDescriptor|router)\b/.test(v)) return false;
  const text = flavor(v);
  if (posix(path) !== SHELL) return !/\bCAPBridgeViewController\b/.test(v);
  return count(v, /\bCAPBridgeViewController\b/g) === 1 && text.includes(SHELL_CLASS) && text.includes(SHELL_WEB_VIEW) && count(v, /\bwebView\s*\(\s*with\b/g) === 1;
};
const WEB_VIEW_CLASS = /\bWKWebView\s*\.\s*(?:self|Type)\b|\bclass\s+\w+[^{]*:[^{]*\bWKWebView\b|=\s*WKWebView\b(?!\s*[.(?!])|\btypealias\s+\w+[^=]*=\s*WKWebView\b|[<,]\s*WKWebView\s*[>,]/;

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
  // The one exception (owner, 2026-12-22): the backend transport and the rider's socket, by type name alone.
  ["URLSession", networkOutside],
  [`URLSession${SOCKET}Task`, socketOutside],
  ["The runtime", hitsWhen((path, v) => RUNTIME.test(CLASS_KEY_FILES.includes(posix(path)) ? v.replace(CLASS_KEY, '""') : v))],
  // And the one line with which the rider's socket puts out a frame.
  ["BSD sockets", hitsWhen((path, v) => BSD.test(posix(path) === RIDER_SOCKET ? v.replace("task?.send(.string(text)) { _ in }", " ") : v))],
  [
    "WKWebView( only in the factory",
    hitsWhen((path, v) => {
      const made = (v.match(/\bWKWebView\s*(?:\.init\s*)?\(|\[\s*WKWebView\s+(?:alloc|new)\b/g) ?? []).length;
      // Its class handed on, a subclass or another name for it would make one out of sight (issue #1152).
      if (isSwift(path) && WEB_VIEW_CLASS.test(v)) return true;
      return made !== (posix(path) === FACTORY ? 1 : 0);
    }),
  ],
  ["one shell, with the factory's web view", hitsWhen((path, v) => isSwift(path) && !ownShell(path, v))],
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
  ...NAME_CHECKS.filter(([name]) => name === "a name off the list"),
  ["an address used elsewhere", reachesElsewhere],
  // Three tests name what they check is off, or read a page of the bundle: that word alone, there alone.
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
const inSocket = (check: string, line: string): Mutation => [check, join(...RIDER_SOCKET.split("/")), "        task.resume()\n", `        task.resume()\n        ${line}\n`, false];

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

const MUTATIONS: Mutation[] = [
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
  // And each in a test file (issue #1152).
  ...BANNED.map(([name, , snippet]): Mutation => [name, join("ios", "App", "AppTests", "FakeHttp.swift"), "import XCTest\n", `import XCTest\nfunc planted() { _ = ${snippet} }\n`, false]),
  ...["go(to: x)", "app.sendAction(s, to: a, from: b, for: c)", "bridge.triggerJSEvent(eventName: e, target: t)", "syscall(1)", "let f = syscall", 'rcmd(&h, p, "a", "b", "c", nil)', 'system("x")', 'open(p, 0); fdopen(1, "r")', "webView.interactionState = s"].map((line) =>
    plant(/go|interaction/.test(line) ? "A page by another way" : /send/.test(line) ? "A selector sent on" : /trigger/.test(line) ? "A script by the bridge" : /fdopen/.test(line) ? "Files in C" : "Processes", line)),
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
  // Beside the player API's own key for a class: the runtime's names, and that key with no quotes round it.
  ...["_ = class_getInstanceMethod(c, s)", "let k = class_id", 'let k = "class_copyMethodList"'].map((line): Mutation => [
    "The runtime", join(...CLASS_KEY_FILES[0]!.split("/")), "enum ClassAnswers {\n", `enum ClassAnswers {\n    ${line}\n`, false,
  ]),
  plant("The runtime", 'let k = "class_id"'),
  // In the transport itself: every session type the exception does not name, and every other check.
  inTransport("URLSession", `let t: URLSession${SOCKET}Task? = nil`),
  inTransport("URLSession", "let t: URLSessionStreamTask? = nil"),
  inTransport("URLSession", "let t: URLSessionDownloadTask? = nil"),
  inTransport("URLSession", "let t: URLSessionUploadTask? = nil"),
  inTransport("URLSession", "let t: NSURLSession? = nil"),
  ...BANNED.filter(([name]) => name !== "URLSession").map(([name, , snippet]) => inTransport(name, `_ = ${snippet}`)),
  // And in the rider's socket (issue #1144): every ban, each way to put something out but its own one among them.
  ...BANNED.filter(([name]) => !name.startsWith("URLSession")).map(([name, , snippet]) => inSocket(name, `_ = ${snippet}`)),
  ...["task.send(.data(d)) { _ in }", "task?.send(.string(other)) { _ in }", "task?.send(.string(text)) { _ in }", "let f = task.send", "let c = connect"].map((line) => inSocket("BSD sockets", line)),
  inSocket("URLSession", "let t: URLSessionStreamTask? = nil"),
  plant("BSD sockets", "task?.send(.string(text)) { _ in }"),
  inTransport("BSD sockets", "task?.send(.string(text)) { _ in }"),
  objc(WRITE, `- (void)p { [peripheral ${WRITE}:d forCharacteristic:c type:0]; }`),
  objc("Loading by name", '- (void)p { dlopen("x", 0); }'),
  plant("WKWebView( only in the factory", "let w = WKWebView(frame: .zero)"),
  plant("WKWebView( only in the factory", "let w = WKWebView.init(frame: .zero, configuration: c)"),
  plant("WKWebView( only in the factory", 'let s = "//"; let w = WKWebView()', true),
  ...["let c = CAPBridgeViewController()", "class Planted: CAPBridgeViewController {}", "typealias Planted = CAPBridgeViewController", "let w = super.webView(with: a, configuration: b)", "let w = super\n        .webView(\n            with: a, configuration: b)"].flatMap(
    (line): Mutation[] => [
      plant("one shell, with the factory's web view", line),
      ["one shell, with the factory's web view", join("ios", "App", "AppTests", "FakeHttp.swift"), "import XCTest\n", `import XCTest\n${line}\n`, false],
      ["one shell, with the factory's web view", join(...SHELL.split("/")), "    private var controller: ModeController?\n", `    private var controller: ModeController?\n    ${line}\n`, false],
    ],
  ),
  ["one shell, with the factory's web view", join(...SHELL.split("/")), "WebViewFactory.make(frame: frame, configuration: configuration)", "super.webView(with: frame, configuration: configuration)", false],
  ["one shell, with the factory's web view", join(...SHELL.split("/")), "override func webView(with frame: CGRect", "func other(with frame: CGRect", false],
  ...["struct Planted { typealias A = WKWebView }", "typealias Planted = WKWebView?", "class Planted: WKWebView {}", "class Planted: UIView, WKWebView {}", "typealias Planted = WKWebView", "let c = make(WKWebView.self)", "let w = make<WKWebView>()"].map((line) =>
    plant("WKWebView( only in the factory", line)),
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
