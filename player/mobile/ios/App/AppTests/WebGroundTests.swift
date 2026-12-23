import XCTest
import UIKit
import WebKit
@testable import App

// The web pages stay clear of the status bar, the notch and the home indicator (issue #1287): the running shell,
// with rider mode's page in it, in a window of each size and with each device's insets. The insets are set, as the
// pinned simulator has only its own.
final class WebGroundTests: XCTestCase {
    private var shell: ShellViewController!
    private var window: UIWindow!
    private var page: WKWebView!
    private var before = CGRect.zero

    override func setUpWithError() throws {
        try super.setUpWithError()
        wait {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            self.shell = scenes.flatMap { $0.windows }.compactMap { $0.rootViewController as? ShellViewController }.first
            return self.shell?.mode == .rider && self.shell?.webView?.url?.path == "/rider.html"
        }
        window = try XCTUnwrap(shell?.view.window)
        page = try XCTUnwrap(shell.webView)
        before = window.frame
        wait { self.evaluate("String(document.querySelector('#rider-code') !== null)") == "true" }
        _ = evaluate("document.activeElement.blur(), ''")
    }

    override func tearDown() {
        if let window, let shell {
            window.frame = before
            shell.additionalSafeAreaInsets = .zero
            window.layoutIfNeeded()
        }
        shell = nil
        window = nil
        page = nil
        super.tearDown()
    }

    private func wait(_ done: () -> Bool) {
        let deadline = Date().addingTimeInterval(Patience.seconds)
        while Date() < deadline, !done() {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    /// The string a script in the page gives back, or nil.
    private func evaluate(_ script: String) -> String? {
        var answer: String?
        var done = false
        page.evaluateJavaScript(script) { value, _ in
            answer = value as? String
            done = true
        }
        wait { done }
        return answer
    }

    private static let devices: [(name: String, size: CGSize, insets: UIEdgeInsets)] = [
        ("notch", CGSize(width: 393, height: 852), UIEdgeInsets(top: 59, left: 0, bottom: 34, right: 0)),
        ("notch, turned", CGSize(width: 852, height: 393), UIEdgeInsets(top: 0, left: 59, bottom: 21, right: 59)),
        ("no notch", CGSize(width: 375, height: 667), UIEdgeInsets(top: 20, left: 0, bottom: 0, right: 0)),
        ("no notch, turned", CGSize(width: 667, height: 375), .zero),
        ("iPad", CGSize(width: 820, height: 1180), UIEdgeInsets(top: 24, left: 0, bottom: 20, right: 0)),
        ("iPad, turned", CGSize(width: 1180, height: 820), UIEdgeInsets(top: 24, left: 0, bottom: 20, right: 0)),
    ]

    /// Gives the window the size and the shell the insets of a device.
    private func become(_ size: CGSize, _ insets: UIEdgeInsets) {
        window.frame = CGRect(origin: .zero, size: size)
        shell.additionalSafeAreaInsets = .zero
        window.layoutIfNeeded()
        let own = shell.view.safeAreaInsets
        shell.additionalSafeAreaInsets = UIEdgeInsets(
            top: insets.top - own.top, left: insets.left - own.left, bottom: insets.bottom - own.bottom, right: insets.right - own.right
        )
        window.layoutIfNeeded()
    }

    /// The four strips of the window outside the insets that have any room.
    private func strips(_ insets: UIEdgeInsets) -> [CGRect] {
        let all = window.bounds
        return [
            CGRect(x: 0, y: 0, width: all.width, height: insets.top),
            CGRect(x: 0, y: all.height - insets.bottom, width: all.width, height: insets.bottom),
            CGRect(x: 0, y: 0, width: insets.left, height: all.height),
            CGRect(x: all.width - insets.right, y: 0, width: insets.right, height: all.height),
        ].filter { !$0.isEmpty }
    }

    /// The brightest there is of the window as it is drawn in `rect`, 0 for black; what is not drawn at all counts as 255.
    private func brightest(_ rect: CGRect) -> UInt8 {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: rect, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        guard let drawn = image.cgImage else { return 255 }
        let row = drawn.width * 4
        var bytes = [UInt8](repeating: 0, count: row * drawn.height)
        bytes.withUnsafeMutableBytes { room in
            let context = CGContext(
                data: room.baseAddress, width: drawn.width, height: drawn.height, bitsPerComponent: 8, bytesPerRow: row,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
            context?.draw(drawn, in: CGRect(x: 0, y: 0, width: drawn.width, height: drawn.height))
        }
        return bytes.enumerated().map { $0.offset % 4 == 3 ? 255 - $0.element : $0.element }.max() ?? 255
    }

    // The page has the space inside the insets and no more: its sizes are shares of that height, the page's own
    // insets are nothing, so none counts twice, and outside it is the app's black, scrolled or not.
    func testThePageIsInsideTheInsetsOfEachDeviceBothWaysUp() {
        for device in Self.devices {
            become(device.size, device.insets)
            XCTAssertEqual(shell.view.safeAreaInsets, device.insets, device.name)
            let free = shell.view.bounds.inset(by: device.insets)
            let place = page.convert(page.bounds, to: shell.view)
            XCTAssertEqual(place, free, device.name)
            guard place == free else { continue }
            let expected = "\(Int(free.width)) \(Int(free.height)) \(Int(free.height))px 0px"
            let script = """
            [document.documentElement.clientWidth, document.documentElement.clientHeight,
             getComputedStyle(document.querySelector('.page')).minHeight, getComputedStyle(document.body).padding].join(' ')
            """
            wait { self.evaluate(script) == expected }
            XCTAssertEqual(evaluate(script), expected, device.name)
        }
    }

    func testNothingIsDrawnUnderTheBarTheNotchOrTheHomeIndicatorWhileThePageIsScrolled() {
        for device in Self.devices {
            become(device.size, device.insets)
            for y in [CGFloat(0), 50, 90] {
                page.scrollView.contentOffset.y = y
                XCTAssertGreaterThan(brightest(shell.view.bounds.inset(by: device.insets)), 200, "\(device.name): the page is not drawn")
                for strip in strips(device.insets) {
                    XCTAssertLessThan(brightest(strip), 4, "\(device.name), scrolled by \(y): something is drawn in \(strip)")
                }
            }
            page.scrollView.contentOffset.y = 0
        }
    }

    // The simulator's own keyboard. The web view makes room for it by itself and scrolls to the field.
    func testWithTheKeyboardOpenTheFieldAndItsKeyAreInViewAndNothingIsUnderTheBar() {
        window.makeKey()
        _ = evaluate("document.querySelector('#rider-code').focus(), ''")
        let script = """
        (() => {
          const seen = visualViewport;
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          return [seen.height < document.documentElement.clientHeight - 100, box('#rider-code').top >= seen.offsetTop,
                  box('[data-action=continue]').bottom <= seen.offsetTop + seen.height].join(' ');
        })()
        """
        wait { self.evaluate(script) == "true true true" }
        XCTAssertEqual(evaluate(script), "true true true", "the keyboard is open, the field is in view, its key is in view")
        XCTAssertGreaterThan(shell.view.safeAreaInsets.top, 0)
        XCTAssertLessThan(brightest(CGRect(x: 0, y: 0, width: window.bounds.width, height: shell.view.safeAreaInsets.top)), 4)
        _ = evaluate("document.activeElement.blur(), ''")
    }

    // TEMPORARY: the pictures for the design verdict, taken by the job's shell (simctl) with the status bar.
    func testAPictures() throws {
        let start = Date()
        var notes: [String] = []
        let scene = try XCTUnwrap(window.windowScene)
        window.makeKey()
        func rest(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
        func turn(_ way: UIInterfaceOrientationMask) {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: way)) { notes.append("turn refused: \($0)") }
            let wide = way != .portrait
            wait { (scene.coordinateSpace.bounds.width > scene.coordinateSpace.bounds.height) == wide && (self.window.bounds.width > self.window.bounds.height) == wide }
            rest(1.5)
        }
        func shoot(_ name: String) {
            let path = "/tmp/classbeat-shots/" + name
            FileManager.default.createFile(atPath: path + ".want", contents: nil)
            let limit = Date().addingTimeInterval(20)
            while Date() < limit, !FileManager.default.fileExists(atPath: path + ".done") { rest(0.1) }
            notes.append("\(name): window \(window.bounds.size), insets \(shell.view.safeAreaInsets), page \(page.convert(page.bounds, to: nil)), scrolled \(page.scrollView.contentOffset) inset \(page.scrollView.contentInset)")
        }
        let measure = """
        (() => { const v = visualViewport, b = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top - v.offsetTop, r.bottom - v.offsetTop].map(Math.round).join('-'); };
        return `seen ${v.width}x${v.height} client ${document.documentElement.clientWidth}x${document.documentElement.clientHeight} inner ${innerHeight} doc ${document.documentElement.scrollHeight} body ${getComputedStyle(document.body).padding} tag ${b('p.mode')} field ${b('#rider-code')} key ${b('[data-action=continue]')} last ${b('nav .key')}`; })()
        """
        // The probe sees what is not clipped.
        let top = CGRect(x: 0, y: 0, width: window.bounds.width, height: 59)
        for (own, inner) in [(true, true), (false, true), (true, false), (false, false)] {
            page.clipsToBounds = own
            page.scrollView.clipsToBounds = inner
            page.scrollView.contentOffset.y = 50
            notes.append("clips \(own) \(inner): brightest at the top \(brightest(top))")
        }
        page.clipsToBounds = true
        page.scrollView.clipsToBounds = true
        page.scrollView.contentOffset.y = 0
        turn(.portrait)
        notes.append(evaluate(measure) ?? "nil")
        shoot("ios-insets-rider-upright")
        _ = evaluate("document.querySelector('#rider-code').focus(), ''")
        rest(3)
        notes.append(evaluate(measure) ?? "nil")
        shoot("ios-insets-rider-upright-keyboard")
        _ = evaluate("window.scrollTo(0, 9999), ''")
        rest(0.5)
        notes.append(evaluate(measure) ?? "nil")
        shoot("ios-insets-extra-rider-upright-keyboard-scrolled-to-the-end")
        _ = evaluate("document.activeElement.blur(), ''")
        rest(1.5)
        turn(.landscapeRight)
        notes.append(evaluate(measure) ?? "nil")
        shoot("ios-insets-rider-turned")
        _ = evaluate("document.querySelector('#rider-code').focus(), ''")
        rest(3)
        notes.append(evaluate(measure) ?? "nil")
        shoot("ios-insets-extra-rider-turned-keyboard")
        _ = evaluate("document.activeElement.blur(), ''")
        rest(1)
        turn(.portrait)

        // The class list as the bundle has it, with a stand-in for native code's answers.
        let list = WebViewFactory.makeDisplay(frame: .zero)
        list.configuration.userContentController.addUserScript(WKUserScript(source: """
        const ROW = (n, title, minutes, songs) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, title, minutes, songs, source: "none" });
        const LIST = { classes: [ROW(1, "Hill repeats", 50, 12), ROW(2, "Tempo builder", 45, 11), ROW(3, "Thursday threshold", 42, 11)], status: "synced" };
        window.Capacitor = {
          PluginHeaders: [{ name: "InstructorMode", methods: ["askRiderMode", "listClasses", "getClass", "syncNow", "unpair", "pairAgain", "followAccess", "openFollowSetting", "follow", "unfollow", "reading", "sendPlay", "sendPause", "sendNext"].map((name) => ({ name, rtype: "promise" })) }],
          nativePromise: (plugin, method) => (method === "listClasses" || method === "syncNow") ? Promise.resolve(LIST) : new Promise(() => {}),
        };
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let host = ListHost()
        let ground = WebGround()
        ground.hold(list)
        host.view = ground
        let over = UIWindow(windowScene: scene)
        over.rootViewController = host
        over.makeKeyAndVisible()
        list.scrollView.contentInsetAdjustmentBehavior = .never
        list.load(URLRequest(url: try XCTUnwrap(URL(string: NavigationPolicy.appOrigin + "/instructor.html"))))
        wait { !list.isLoading && list.url != nil }
        rest(1.5)
        shoot("ios-insets-class-list-upright")
        turn(.landscapeRight)
        shoot("ios-insets-class-list-turned")
        turn(.portrait)
        over.isHidden = true
        window.makeKeyAndVisible()
        notes.append("all in \(Date().timeIntervalSince(start)) s")
        try notes.joined(separator: "\n").write(toFile: "/tmp/classbeat-shots/notes.txt", atomically: true, encoding: .utf8)
    }
}

private final class ListHost: UIViewController {
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}
