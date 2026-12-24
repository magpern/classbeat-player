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
        PageWatch.look("before " + name)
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
        PageWatch.look("end " + name)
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
}

// TEMPORARY MEASUREMENT (issue #1343), removed before the review.
final class PageWatch: NSObject, XCTestObservation {
    static let shared = PageWatch()
    static var on = false
    static func start() {
        guard !on else { return }
        on = true
        XCTestObservationCenter.shared.addTestObserver(shared)
    }

    func testSuiteDidFinish(_ testSuite: XCTestSuite) { PageWatch.look("after " + testSuite.name) }

    static func look(_ label: String) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let shell = scenes.flatMap({ $0.windows }).compactMap({ $0.rootViewController as? ShellViewController }).first,
              let page = shell.webView, let window = shell.view.window else { print("PAGEWATCH \(label): no shell"); return }
        func ask(_ script: String) -> String {
            var got: String?
            page.evaluateJavaScript(script) { value, error in got = (value as? String) ?? "error \(String(describing: error))" }
            let end = Date().addingTimeInterval(5)
            while Date() < end, got == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
            return got ?? "no answer"
        }
        let bright = brightest(window)
        let ticks = Ticks()
        _ = ask("window.__n = 0; if (!window.__on) { window.__on = 1; (function f() { window.__n++; requestAnimationFrame(f) })() }; ''")
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        ticks.link?.invalidate()
        let state = ask("""
        [location.pathname, document.visibilityState, document.hasFocus(), document.activeElement && document.activeElement.id, 'raf', window.__n,
         innerWidth, innerHeight, 'dvh', getComputedStyle(document.querySelector('.page') || document.body).minHeight, visualViewport.height, visualViewport.scale, scrollY].join(' ')
        """)
        let others = scenes.flatMap { $0.windows }.map { "\(type(of: $0)):\($0.isHidden):\($0.isKeyWindow):\($0.frame)" }
        print("PAGEWATCH \(label): bright \(bright) links \(ticks.count) js[\(state)] app \(UIApplication.shared.applicationState.rawValue) scene \(scenes.map { $0.activationState.rawValue }) loading \(page.isLoading) page \(page.frame) hidden \(page.isHidden) offset \(page.scrollView.contentOffset) content \(page.scrollView.contentSize) inset \(page.scrollView.adjustedContentInset) animations \(UIView.areAnimationsEnabled) windows \(others)")
        fflush(stdout)
    }

    static func brightest(_ window: UIWindow) -> UInt8 {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        guard let drawn = image.cgImage else { return 1 }
        let row = drawn.width * 4
        var bytes = [UInt8](repeating: 0, count: row * drawn.height)
        bytes.withUnsafeMutableBytes { room in
            CGContext(data: room.baseAddress, width: drawn.width, height: drawn.height, bitsPerComponent: 8, bytesPerRow: row,
                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?
                .draw(drawn, in: CGRect(x: 0, y: 0, width: drawn.width, height: drawn.height))
        }
        // Below the status bar, whose clock is light.
        return bytes.enumerated().filter { $0.offset >= row * 70 && $0.offset % 4 != 3 }.map { $0.element }.max() ?? 1
    }

    private final class Ticks: NSObject {
        var link: CADisplayLink?
        var count = 0
        override init() {
            super.init()
            link = CADisplayLink(target: self, selector: #selector(tick))
            link?.add(to: .main, forMode: .common)
        }
        @objc func tick() { count += 1 }
    }
}
