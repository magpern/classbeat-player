import XCTest
import UIKit
import WebKit
import Capacitor
@testable import App

// The running shell, as the hosted test app launched it (issue #894).
final class ShellTests: XCTestCase {
    private func shell() throws -> ShellViewController {
        let deadline = Date().addingTimeInterval(Patience.seconds)
        while Date() < deadline {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let roots = scenes.flatMap { $0.windows }.compactMap { $0.rootViewController as? ShellViewController }
            if let shell = roots.first, shell.webView != nil, shell.bridge != nil { return shell }
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
        throw ShellMissing()
    }

    // Issue #932: the iOS build ships with Swedebeat off (test/ios-swedebeat.test.ts keeps the page in step).
    func testSwedebeatIsOffInTheShippedBuild() {
        XCTAssertFalse(SwedebeatSetting.swedebeatEnabled)
    }

    func testTheWebViewIsHardened() throws {
        let webView = try XCTUnwrap(try shell().webView)
        let config = webView.configuration
        XCTAssertFalse(config.allowsInlineMediaPlayback)
        XCTAssertFalse(config.allowsAirPlayForMediaPlayback)
        XCTAssertFalse(config.allowsPictureInPictureMediaPlayback)
        XCTAssertEqual(config.mediaTypesRequiringUserActionForPlayback, .all)
        XCTAssertFalse(config.preferences.javaScriptCanOpenWindowsAutomatically)
        XCTAssertFalse(webView.allowsLinkPreview)
        XCTAssertTrue(config.urlSchemeHandler(forURLScheme: "capacitor") is LockedSchemeHandler)
        XCTAssertTrue(webView.navigationDelegate is LockedNavigation)
        XCTAssertTrue(webView.uiDelegate is LockedNavigation)
        if #available(iOS 16.4, *) {
            XCTAssertEqual(webView.isInspectable, BuildFlavor.isDebug)
        }
        XCTAssertEqual(HTTPCookieStorage.shared.cookieAcceptPolicy, .never)
    }

    func testTheBridgeServesTheBundleOnlyWithItsCorePluginsOffAndTheModePluginsOn() throws {
        let bridge = try XCTUnwrap(try shell().bridge as? CapacitorBridge)
        XCTAssertEqual(bridge.config.serverURL.absoluteString, NavigationPolicy.appOrigin)
        XCTAssertEqual(bridge.config.allowedNavigationHostnames, [])
        XCTAssertEqual(bridge.config.isWebDebuggable, BuildFlavor.isDebug)
        XCTAssertFalse(bridge.config.getPluginConfig("CapacitorHttp").getBoolean("enabled", true))
        XCTAssertFalse(bridge.config.getPluginConfig("CapacitorCookies").getBoolean("enabled", true))
        let names = try XCTUnwrap(WebViewFactory.registeredPlugins(bridge))
        XCTAssertEqual(Set(names), PluginPolicy.known)
    }

    func testTheSchemeHandlerServesTheBundleOnly() throws {
        let webView = try XCTUnwrap(try shell().webView)
        let inner = RecordingHandler()
        let locked = LockedSchemeHandler(wrapping: inner)
        for url in ["capacitor://localhost/_capacitor_file_/var/mobile/x", "capacitor://localhost/%5Fcapacitor_http_interceptor_"] {
            let task = FakeTask(url)
            locked.webView(webView, start: task)
            XCTAssertTrue(task.failed, url)
        }
        XCTAssertEqual(inner.started, 0)
        let task = FakeTask("capacitor://localhost/index.html")
        locked.webView(webView, start: task)
        XCTAssertFalse(task.failed)
        XCTAssertEqual(inner.started, 1)
    }

    // Issue #1279: the clock and the battery are light on the app's black in light appearance too. The style in
    // Info.plist is the launch screen's. The shell's is what Capacitor's SystemBars plugin sets from
    // capacitor.config.json as the bridge loads; the pages and the native screens are all that controller's.
    // The last line is the style the system then draws the bar in.
    func testTheStatusBarIsLightInLightAppearance() throws {
        XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "UIStatusBarStyle") as? String, "UIStatusBarStyleLightContent")
        let shell = try shell()
        XCTAssertEqual(shell.preferredStatusBarStyle, .lightContent)
        XCTAssertNil(shell.childForStatusBarStyle)
        let window = try XCTUnwrap(shell.view.window)
        let before = window.overrideUserInterfaceStyle
        window.overrideUserInterfaceStyle = .light
        defer { window.overrideUserInterfaceStyle = before }
        window.makeKey()
        shell.setNeedsStatusBarAppearanceUpdate()
        let bar = try XCTUnwrap(window.windowScene?.statusBarManager)
        let deadline = Date().addingTimeInterval(Patience.seconds)
        while Date() < deadline, bar.statusBarStyle != .lightContent {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
        XCTAssertEqual(bar.statusBarStyle, .lightContent)
    }

    func testTheAppOpensInRiderModeOnItsStartPage() throws {
        let shell = try riderShell()
        XCTAssertEqual(shell.mode, .rider)
        XCTAssertEqual(shell.webView?.url?.path, "/rider.html")
    }

    /// The shell once rider mode's start page is up (the app opens through the blank page).
    private func riderShell() throws -> ShellViewController {
        let shell = try shell()
        let deadline = Date().addingTimeInterval(Patience.seconds)
        while Date() < deadline, !(shell.mode == .rider && shell.webView?.url?.path == "/rider.html") {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
        return shell
    }

    func testANavigationAwayFromTheBundleIsCancelled() throws {
        let shell = try riderShell()
        let webView = try XCTUnwrap(shell.webView)
        // The shell's own delegate would open a tapped link for real: one over its gate, with a fake browser.
        let gate = try XCTUnwrap((webView.navigationDelegate as? LockedNavigation)?.gate)
        let inner = try XCTUnwrap(shell.bridge as? CapacitorBridge).webViewDelegationHandler
        let browser = FakeBrowser()
        let navigation = LockedNavigation(wrapping: inner, gate: gate, browser: browser)
        let cases: [(String, Bool?, WKNavigationType, WKNavigationActionPolicy)] = [
            // In rider mode only rider mode's page may show; neither the blank page nor instructor mode's.
            ("capacitor://localhost/rider.html", true, .other, .allow),
            ("capacitor://localhost/index.html", true, .other, .cancel),
            ("capacitor://localhost/instructor.html", true, .other, .cancel),
            ("capacitor://localhost/room.html", true, .linkActivated, .cancel),
            ("capacitor://localhost/rider.html", false, .other, .cancel),
            ("capacitor://localhost/index.html", false, .other, .cancel),
            ("capacitor://localhost/index.html", nil, .linkActivated, .cancel),
            ("capacitor://localhost/_capacitor_file_/x", true, .other, .cancel),
            ("https://example.com/", true, .other, .cancel),
            ("https://example.com/", false, .linkActivated, .cancel),
            ("http://example.com/", true, .linkActivated, .cancel),
            ("tel:123", true, .linkActivated, .cancel),
            // A tapped https link goes outside, from the page or towards a new window.
            ("https://example.com/", true, .linkActivated, .cancel),
            ("https://example.org/a", nil, .linkActivated, .cancel),
        ]
        for (url, mainFrame, type, expected) in cases {
            var decided: WKNavigationActionPolicy?
            let action = FakeAction(url, mainFrame: mainFrame, type: type)
            navigation.webView(webView, decidePolicyFor: action) { decided = $0 }
            XCTAssertEqual(decided, expected, url)
        }
        XCTAssertEqual(browser.opened, ["https://example.com/", "https://example.org/a"])
    }

    func testThePageGetsNoNewWindow() throws {
        let webView = try XCTUnwrap(try shell().webView)
        let delegate = try XCTUnwrap(webView.uiDelegate)
        let action = FakeAction("https://example.com/", mainFrame: nil, type: .linkActivated)
        let made = delegate.webView?(webView, createWebViewWith: WKWebViewConfiguration(), for: action, windowFeatures: WKWindowFeatures())
        XCTAssertNil(made)
    }
}

private struct ShellMissing: Error {}

private final class RecordingHandler: NSObject, WKURLSchemeHandler {
    var started = 0
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) { started += 1 }
    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

private final class FakeTask: NSObject, WKURLSchemeTask {
    let request: URLRequest
    var failed = false
    init(_ url: String) { request = URLRequest(url: URL(string: url)!) }
    func didReceive(_ response: URLResponse) {}
    func didReceive(_ data: Data) {}
    func didFinish() {}
    func didFailWithError(_ error: Error) { failed = true }
}

private final class FakeFrame: WKFrameInfo {
    private let main: Bool
    init(main: Bool) { self.main = main; super.init() }
    override var isMainFrame: Bool { main }
}

private final class FakeAction: WKNavigationAction {
    private let fakeRequest: URLRequest
    private let frame: WKFrameInfo?
    private let type: WKNavigationType
    init(_ url: String, mainFrame: Bool?, type: WKNavigationType) {
        fakeRequest = URLRequest(url: URL(string: url)!)
        frame = mainFrame.map { FakeFrame(main: $0) }
        self.type = type
        super.init()
    }
    override var request: URLRequest { fakeRequest }
    override var targetFrame: WKFrameInfo? { frame }
    override var navigationType: WKNavigationType { type }
}
