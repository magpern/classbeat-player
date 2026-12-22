// What the iOS app's Swift may reach (issue #1143, ADR 0016 section 8), as allowlists: the system names it
// may use, and every line that makes an address, opens one or loads a page. Anything new fails until
// it is added here on purpose. The network's own types stay with ios-transport-rules.ts.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { ownNames, ownNamesOff } from "./ios-own-names.ts";
import { isSwift } from "./ios-sources.ts";
import { BACKEND_TRANSPORT } from "./ios-transport-rules.ts";
import { swiftCode, swiftSource } from "./swift-lex.ts";

const posix = (path: string): string => path.split(sep).join("/");
const APP = "ios/App/App/";

/** Every name with a capital that the app uses and does not declare: types, C functions and constants. */
export const APP_NAMES = new Set(
  (
    "Any AnyClass AnyObject Array Bool Bundle CAPBridgeViewController CAPBridgedPlugin CAPPlugin CAPPluginCall CAPPluginMethod " +
    "CAPPluginReturnPromise CFBooleanGetTypeID CFDictionary CFGetTypeID CFString CFTypeRef CGFloat CGRect CLOCK_MONOTONIC CapacitorBridge " +
    "CapacitorRouter CaseIterable CocoaError ConnectionOptions CustomDebugStringConvertible CustomReflectable CustomStringConvertible DEBUG Data " +
    "DispatchQueue Double Element Equatable Error FileManager HTTPCookieStorage HTTPURLResponse InstanceConfiguration InstanceDescriptor Int " +
    "Int64 JSONSerialization LAContext LaunchOptionsKey Mirror NSAttributedString NSDirectionalEdgeInsets NSLayoutConstraint NSNotFound NSNull " +
    "NSNumber NSObject NSRange NSRegularExpression NSString NotificationCenter OSStatus OperationQueue ResponseDisposition Router Scalar " +
    "SecItemAdd SecItemCopyMatching SecItemDelete Self Sequence Set String Swift Timer UIAccessibility UIAction UIAlertAction UIAlertController " +
    "UIApplication UIApplicationDelegate UIButton UIColor UIEdgeInsets UIFont UILabel UIResponder UIScene UISceneConfiguration UISceneSession " +
    "UIScreenEdgePanGestureRecognizer UIStackView UIView UIViewController UIWindow UIWindowScene UIWindowSceneDelegate UInt8 URL URLComponents " +
    "URLError URLRequest URLResourceValues URLResponse URLSession URLSessionConfiguration URLSessionDataDelegate URLSessionDataTask " +
    "URLSessionTask UTF8 Unicode UserDefaults Void WKFrameInfo WKMediaCaptureType WKNavigation WKNavigationAction WKNavigationActionPolicy " +
    "WKNavigationDelegate WKPermissionDecision WKScriptMessage WKScriptMessageHandler WKSecurityOrigin WKUIDelegate WKURLSchemeHandler " +
    "WKURLSchemeTask WKUserContentController WKWebView WKWebViewConfiguration WKWebsiteDataStore WKWindowFeatures WebViewAssetHandler " +
    "WebViewDelegationHandler"
  ).split(" "),
);

/** What the tests use besides. */
export const TEST_NAMES = new Set(
  (
    "ArraySlice CGSize Character Date Dictionary NSDictionary NSError NSHomeDirectory NSLock ObjCBool RunLoop Selector StaticString Thread " +
    "UIGraphicsImageRenderer UInt URLProtocol UUID WKNavigationType XCTAssertEqual XCTAssertFalse XCTAssertGreaterThan " +
    "XCTAssertGreaterThanOrEqual XCTAssertLessThan XCTAssertLessThanOrEqual XCTAssertNil XCTAssertNoThrow XCTAssertNotEqual XCTAssertNotNil " +
    "XCTAssertThrowsError XCTAssertTrue XCTAttachment XCTFail XCTSkip XCTUnwrap XCTestCase"
  ).split(" "),
);

/** A name declared off the list of our own, or in the place of the system's (issue #1152). */
export const namedLikeTheSystem = ownNamesOff((n) => APP_NAMES.has(n) || TEST_NAMES.has(n));

/** A system name off the list. It reads the code alone, so the words of a string are no names. */
export function unlistedNames(path: string, text: string): string[] {
  const code = swiftCode(text).replace(/\bimport\s+[\w.]+/g, "");
  const names = new Set([...code.matchAll(/\b[A-Z]\w*/g)].map((m) => m[0]));
  const app = posix(path).startsWith(APP);
  return [...names].filter((n) => !ownNames(path).has(n) && !APP_NAMES.has(n) && (app || !TEST_NAMES.has(n)));
}
export const unlistedName: Check = (path, text) => isSwift(path) && unlistedNames(path, text).length > 0;

/** An address made, taken apart or opened, text with attributes, the bundle, and any call of a load or an
 * open with an argument, whatever it is called on (issue #1152). ios-readable.ts refuses a kept or split one. */
const REACHES =
  /\b(URL|URLRequest|URLComponents|URLError|URLResourceValues|NSAttributedString|Bundle)\b|\bUIApplication\s*\.\s*shared|\.\s*load\s*\((?!\s*\))|\.\s*init\s*\(\s*(string|url|request)\b|\bopen\s*\([^)]*\boptions\b|(?<!\bfunc\s+)\b(load(Request)?|open(URL)?)\s*\((?!\s*\))/;
/** Each such line of the app, by file and in order. The transport's own are pinned in ios-transport-shape.ts. */
export const LINES: Readonly<Record<string, readonly string[]>> = {
  "ClassCacheFolder.swift": [
    "let url: URL",
    "init(base: URL, files: FileManager = .default) {",
    "static func applicationSupport(_ files: FileManager = .default) throws -> URL {",
    "var values = URLResourceValues()",
    "static func launch(base: () throws -> URL, store: () -> SecretStore, files: FileManager = .default) -> (store: SecretStore, cache: ClassCacheFolder?) {",
  ],
  "DisplayScene.swift": [
    "load(page)",
    "guard let url = URL(string: NavigationPolicy.appOrigin + page) else { return }",
    "webView?.load(URLRequest(url: url))",
  ],
  "ExternalDisplay.swift": [
    "surface.load(page)",
  ],
  "LockedNavigation.swift": [
    "UIApplication.shared.open(link, options: [:], completionHandler: nil)",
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
    "effects.open(.rider)",
    "effects.open(target)",
  ],
  "PageOpener.swift": [
    "steps.load(Self.blank)",
    "steps.load(ModePolicy.startPage(mode))",
  ],
  "PairingScreenView.swift": [
    "label?.attributedText = NSAttributedString(string: code, attributes: [.font: label?.font ?? PairingFonts.number(21),.foregroundColor: light1,.kern: (label?.font.pointSize ?? 21) * 0.15,",
    "label?.accessibilityAttributedLabel = NSAttributedString(string: code, attributes: [.accessibilitySpeechSpellOut: true])",
  ],
  "PhonePairingPorts.swift": [
    'guard let url = URL(string: page), url.scheme == "https" || url.scheme == "http" else { return false }',
    "UIApplication.shared.open(url, options: [:], completionHandler: nil)",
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
  "ShellViewController.swift": [
    'let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"',
    "guard let url = URL(string: NavigationPolicy.appOrigin + path) else { return }",
    "webView?.load(URLRequest(url: url))",
    "UIApplication.shared.isIdleTimerDisabled = on",
  ],
  "WebViewFactory.swift": [
    'precondition(config.serverURL.absoluteString == NavigationPolicy.appOrigin, "classbeat: server URL")',
  ],
};
export const reachingLines = (text: string): string[] =>
  // A line that only carries a chain on belongs to the one before it.
  swiftSource(text)
    .replace(/\s*\n\s*(?=\??\.\s*\w)/g, "")
    .split("\n")
    .filter((l) => REACHES.test(l))
    .map((l) => l.trim());
export const reachesElsewhere: Check = (path, text) => {
  const p = posix(path);
  if (!isSwift(path) || !p.startsWith(APP) || p === BACKEND_TRANSPORT) return false;
  return JSON.stringify(reachingLines(text)) !== JSON.stringify(LINES[p.slice(APP.length)] ?? []);
};
