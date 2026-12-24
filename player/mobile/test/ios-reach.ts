// What the iOS app's Swift may reach (issue #1143, ADR 0016 section 8), as an allowlist: every line that
// makes an address, opens one or loads a page. Anything new fails until it is added here on purpose. The
// names it may use are in ios-system-names.ts, and the network's own types in ios-transport-rules.ts.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { isSwift } from "./ios-sources.ts";
import { BACKEND_TRANSPORT } from "./ios-transport-rules.ts";
import { closing } from "./swift-names.ts";
import { swiftCode, swiftSource } from "./swift-lex.ts";

const posix = (path: string): string => path.split(sep).join("/");
const APP = "ios/App/App/";

/** An address made, taken apart or opened, text with attributes, the bundle, and any call of a load or an
 * open with an argument, whatever it is called on (issue #1152), our own openPage and the room screen's show
 * among them. ios-readable.ts refuses a kept or split one. */
const REACHES =
  /\b(URL|URLRequest|URLComponents|URLError|URLResourceValues|NSAttributedString|Bundle)\b|\bUIApplication\s*\.\s*shared|\.\s*load\s*\((?!\s*\))|\.\s*init\s*\(\s*(string|url|request)\b|\bopen\s*\([^)]*\boptions\b|(?<!\bfunc\s+)\b(load(Request)?|open(URL|Page)?)\s*\((?!\s*\))|\bopenPage\b(?!\s*\()|(?<!\bfunc\s+)\bshow\s*\([^,()]*(?:,(?!\s*\w+\s*:)|$)|(?<!\bclass\s+)\bSafariBrowser\b/;
/** Each such line of the app, by file and in order. The transport's own are pinned in ios-transport-shape.ts. */
export const LINES: Readonly<Record<string, readonly string[]>> = {
  "ClassCacheFolder.swift": [
    "let url: URL",
    "init(base: URL, files: FileManager = .default) {",
    "static func applicationSupport(_ files: FileManager = .default) throws -> URL {",
    "var values = URLResourceValues()",
    "base: () throws -> URL, first: (URL, Presence) -> Bool, store: () -> SecretStore, files: FileManager = .default",
  ],
  "DisplayScene.swift": [
    "load(page)",
    "guard let url = URL(string: NavigationPolicy.appOrigin + page) else { return }",
    "webView?.load(URLRequest(url: url))",
  ],
  "DiskFlush.swift": [
    "static func flush(_ url: URL) throws {",
    "let fd = open(url.path, O_RDONLY)",
  ],
  "DefaultsModeStore.swift": [
    "private let base: URL?",
    "private let look: (URL) throws -> Void",
    "private let flush: (URL) throws -> Void",
    "_ defaults: UserDefaults = .standard, base: URL?, look: @escaping (URL) throws -> Void = Presence.reach,",
    "flush: @escaping (URL) throws -> Void = DiskFlush.flush, reread: @escaping () -> Void = FirstLaunch.rereadDefaults",
    "private var file: URL? { base?.appendingPathComponent(Self.fileName) }",
  ],
  "FirstLaunch.swift": [
    "static func of(_ url: URL, _ look: (URL) throws -> Void = Presence.reach) -> Presence {",
    "static func reach(_ url: URL) throws {",
    "let base: URL",
    "var look: (URL) throws -> Void = Presence.reach",
    "var flush: (URL) throws -> Void = DiskFlush.flush",
    "private var mark: URL { base.appendingPathComponent(Self.fileName) }",
  ],
  "ExternalDisplay.swift": [
    "surface.load(page)",
    "surface.show(display, page, gone: gone, crashed: dead)",
  ],
  "FileClassCache.swift": [
    "private let flush: (URL) throws -> Void",
    "private let delete: (URL) throws -> Void",
    "private let documents: URL",
    "private let stateFile: URL",
    "flush: @escaping (URL) throws -> Void = DiskFlush.flush, delete: ((URL) throws -> Void)? = nil",
    "private func exists(_ file: URL) -> Bool { files.fileExists(atPath: file.path) }",
    "private func bytes(_ file: URL) throws -> [UInt8]? {",
    "private func write(_ file: URL, _ bytes: [UInt8]) throws {",
    "private func file(_ id: String, _ end: String = FileClassCache.suffix) throws -> URL {",
  ],
  "LockedNavigation.swift": [
    "browser.open(link)",
  ],
  "LockedSchemeHandler.swift": [
    "urlSchemeTask.didFailWithError(URLError(.unsupportedURL))",
  ],
  "ModeController.swift": [
    "pairing.open(instructor: false) { [weak self] made in self?.pairingLeft(made) }",
    "pairing.open(instructor: true) { [weak self] made in self?.pairingLeft(made) }",
    "opener.open(mode)",
    "loader.load(path)",
  ],
  "ModeHolder.swift": [
    "effects?.open(.rider)",
    "effects.open(target)",
  ],
  "PageOpener.swift": [
    "steps.load(Self.blank)",
    "steps.load(ModePolicy.startPage(mode))",
  ],
  "PairingUi.swift": [
    "if case let .waiting(_, page, _) = service.view() { _ = ports.openPage(page) }",
  ],
  "PairingScreenParts.swift": [
    "label?.attributedText = NSAttributedString(string: code, attributes: [.font: label?.font ?? PairingFonts.number(21),.foregroundColor: light1,.kern: (label?.font.pointSize ?? 21) * 0.15,",
    "label?.accessibilityAttributedLabel = NSAttributedString(string: code, attributes: [.accessibilitySpeechSpellOut: true])",
  ],
  "PhonePairingPorts.swift": [
    'guard let url = URL(string: page), url.scheme == "https" || url.scheme == "http" else { return false }',
    "browser.open(url)",
  ],
  "OutsideBrowser.swift": [
    "func open(_ page: URL)",
    "func open(_ page: URL) {",
    "UIApplication.shared.open(page, options: [:], completionHandler: nil)",
  ],
  "UnlockWait.swift": [
    "var readable: Bool { UIApplication.shared.isProtectedDataAvailable }",
  ],
  "Policy/ExternalDisplayPolicy.swift": [
    "guard let raw = URLComponents(string: url)?.percentEncodedPath,",
  ],
  "Policy/NavigationPolicy.swift": [
    "private static func hasUser(_ url: URLComponents) -> Bool {",
    "guard let parts = URLComponents(string: url) else { return false }",
    'guard let parts = URLComponents(string: url), parts.scheme == "https" else { return .refuse }',
  ],
  "Policy/RiderSession.swift": [
    "let opened = transport.open(events)",
  ],
  "RiderBridge.swift": [
    'case "open": session.open(reply)',
  ],
  "RiderSocket.swift": [
    "private func handshake() -> URLRequest? {",
    "let url = URL(string: address) else { return nil }",
    "var out = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 86_400)",
    "newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void",
  ],
  "ShellViewController.swift": [
    "WebViewFactory.lock(webView, bridge: bridge, gate: controller, browser: SafariBrowser()) { [weak controller] in controller?.exposed }",
    'let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"',
    "let ports = PhonePairingPorts(cache: cache, browser: SafariBrowser())",
    "guard let url = URL(string: NavigationPolicy.appOrigin + path) else { return }",
    "webView?.load(URLRequest(url: url))",
    "UIApplication.shared.isIdleTimerDisabled = on",
  ],
  "WebViewFactory.swift": [
    'precondition(config.serverURL.absoluteString == NavigationPolicy.appOrigin, "classbeat: server URL")',
  ],
};
/** The tests' own: the same calls, a request, the app itself, the real transport, and the app's types and
 * delegate methods that open or load for real. The browser outside the app is the fake one (issue #1165): the real
 * one, what makes it (a shell, a scene) and the running web view's delegates, which hold it, are all here. */
const TEST_REACHES = /(?<!\bfunc\s+)\b(load(Request)?|open(URL|Page)?)\s*\((?!\s*\))|\bopenPage\b(?!\s*\()|(?<!\bfunc\s+)\bshow\s*\([^,()]*(?:,(?!\s*\w+\s*:)|$)|\bURLRequest\s*\(|\bUIApplication\s*\.\s*shared|\b(HttpsBackendTransport|backendTransport|standIns|BackendExchange|RiderSocket|riderTransport|PhonePairingPorts|SceneRoomSurface|WebPageLoader|decidePolicyFor|createWebViewWith|SafariBrowser|LockedNavigation|navigationDelegate|uiDelegate)\b|\b(ShellViewController|SceneDelegate)\s*(?:\.\s*init\s*)?\(|\b(ShellViewController|SceneDelegate)\s*\.\s*(init|self)\b/;
/** Each such line of the tests (issue #1152): a test loads the bundled page or uses FakeHttp, never the network. */
export const TEST_LINES: Readonly<Record<string, readonly string[]>> = {
  "BackendPairingTests.swift": [
    'origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: HttpsBackendTransport.onFakeHttp(),',
  ],
  "BackendTransportTests.swift": [
    "private func call(_ transport: HttpsBackendTransport, _ request: BackendRequest) -> HttpAnswer? {",
    "XCTAssertEqual(HttpsBackendTransport(buildOrigin: origin, allowLoopbackHttp: false) { _ in }.timeoutMs, 10_000)",
    "let exchange = BackendExchange(cap: 1) { _ in }",
    "let transport = HttpsBackendTransport.onFakeHttp()",
    "XCTAssertTrue(ShellViewController.backendTransport(origin: nil, debug: true) is OfflineTransport)",
    "XCTAssertTrue(ShellViewController.backendTransport(origin: origin, debug: false) is HttpsBackendTransport)",
  ],
  "ClassCacheFolderTests.swift": [
    "PhonePairingPorts(cache: ClosedClassCache(), browser: FakeBrowser()).forgetCache()",
    "let ports = PhonePairingPorts(cache: ClosedClassCache(), browser: browser)",
    "XCTAssertTrue(ports.openPage(page), page)",
    "XCTAssertFalse(ports.openPage(page), page)",
    "PhonePairingPorts(cache: FileClassCache(folder: folder), browser: FakeBrowser()).forgetCache()",
  ],
  "DisplayTests.swift": [
    "webView.load(URLRequest(url: try XCTUnwrap(URL(string: NavigationPolicy.appOrigin + ExternalDisplayPolicy.idlePage))))",
    "webView.navigationDelegate = navigation",
    "webView.uiDelegate = navigation",
    "webView.navigationDelegate = navigation",
    "navigation.webView(webView, decidePolicyFor: action) { decided = $0 }",
    "XCTAssertNil(navigation.webView(webView, createWebViewWith: WKWebViewConfiguration(), for: action, windowFeatures: WKWindowFeatures()))",
    "fakeRequest = URLRequest(url: URL(string: url)!)",
  ],
  "FakeHttp.swift": [
    "client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: next), redirectResponse: response)",
    "extension HttpsBackendTransport {",
    ") -> HttpsBackendTransport {",
    "HttpsBackendTransport(",
    "timeoutMs: timeoutMs, standIns: [FakeHttp.self]",
  ],
  "LiveRiderTransportTests.swift": [
    "session.open(reply)",
    "session.open(reply)",
    "session.open(reply)",
    "session.open(reply)",
    "session.open(reply)",
    "XCTAssertTrue(ShellViewController.riderTransport(origin: nil, debug: true, calls: backend) is OfflineRiderTransport)",
    "XCTAssertTrue(ShellViewController.riderTransport(origin: origin, debug: false, calls: backend) is LiveRiderTransport)",
  ],
  "PageOpenerTests.swift": [
    "opener.open(.instructor)",
    "opener.open(.instructor)",
    "opener.open(.rider)",
    "opener.open(.rider)",
    "opener.open(.rider)",
  ],
  "TurnedWindowTests.swift": [
    "let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }",
  ],
  "PairingUiTests.swift": [
    "ui.open(instructor: instructor) { [unowned self] made in self.left.append(made) }",
    "open(instructor: instructor)",
  ],
  "RiderSessionTests.swift": [
    "session.open(reply)",
    "session.open(reply)",
    "session.open(reply)",
    "let link = OfflineRiderTransport { posted.append($0) }.open(heard)",
    "OfflineRiderTransport { posted.append($0) }.open(shut).close()",
  ],
  "ShellTests.swift": [
    "let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }",
    "XCTAssertTrue(webView.navigationDelegate is LockedNavigation)",
    "XCTAssertTrue(webView.uiDelegate is LockedNavigation)",
    "let gate = try XCTUnwrap((webView.navigationDelegate as? LockedNavigation)?.gate)",
    "let navigation = LockedNavigation(wrapping: inner, gate: gate, browser: browser)",
    "navigation.webView(webView, decidePolicyFor: action) { decided = $0 }",
    "let delegate = try XCTUnwrap(webView.uiDelegate)",
    "let made = delegate.webView?(webView, createWebViewWith: WKWebViewConfiguration(), for: action, windowFeatures: WKWindowFeatures())",
    "init(_ url: String) { request = URLRequest(url: URL(string: url)!) }",
    "fakeRequest = URLRequest(url: URL(string: url)!)",
  ],
  "WebGroundTests.swift": [
    "let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }",
  ],
};
/** A call of the room screen's show with a page: a second argument with no label, whatever brackets the first
 * one has (issue #1144), or an argument that goes on to another line; or show named with no call right after
 * it, as openPage above. The strings' words are out, so a bracket in one counts for nothing. */
const showsPage = (line: string): boolean => {
  const code = swiftCode(line);
  if (/\bshow\b(?!\s*\()/.test(code)) return true;
  return [...code.matchAll(/(?<!\bfunc\s+)\bshow\s*\(/g)].some((m) => {
    for (let i = m.index + m[0].length; i < code.length; i++) {
      if (code[i] === ")") return false;
      if (code[i] === ",") return !/^\s*\w+\s*:/.test(code.slice(i + 1));
      if ("([{".includes(code[i]!)) i = closing(code, i);
    }
    return true;
  });
};
export const reachingLines = (text: string, re = REACHES): string[] =>
  // A line that only carries a chain on belongs to the one before it.
  swiftSource(text)
    .replace(/\s*\n\s*(?=\??\.\s*\w)/g, "")
    // The room screen's show has its page on a line of its own.
    .replace(/(\bshow\()\s*\n\s*([^\n]*,)\s*\n\s*/g, "$1$2 ")
    .split("\n")
    .filter((l) => re.test(l) || showsPage(l))
    .map((l) => l.trim());
export const reachesElsewhere: Check = (path, text) => {
  const p = posix(path);
  if (isSwift(path) && !p.startsWith(APP)) return JSON.stringify(reachingLines(text, TEST_REACHES)) !== JSON.stringify(TEST_LINES[p.replace(/^.*\//, "")] ?? []);
  if (!isSwift(path) || p === BACKEND_TRANSPORT) return false;
  return JSON.stringify(reachingLines(text)) !== JSON.stringify(LINES[p.slice(APP.length)] ?? []);
};
