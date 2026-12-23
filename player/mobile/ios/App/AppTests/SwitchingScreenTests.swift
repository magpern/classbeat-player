import XCTest
import UIKit
@testable import App

// The native switching screen (issue #1259, docs/design/app-modes.md "Switching"): its words and their
// order, its colours, that a screen reader is given the title once, and that all of it stays inside the
// window at every size and text size. Each state is kept as a screenshot.
final class SwitchingScreenTests: XCTestCase {
    private var host: UIViewController!
    private var screens: AlertScreens!
    private var category = UIContentSizeCategory.large
    private var announced: [UIView] = []

    /// Every window the spec names (app.md A1): the phones and the tablets, both ways up, and the smallest
    /// iPhones iOS 16 runs on (the second with Display Zoom).
    private static let windows: [(CGFloat, CGFloat)] = [
        (390, 844), (844, 390), (360, 640), (640, 360), (768, 1024), (1024, 768),
        (375, 667), (667, 375), (320, 568), (568, 320),
    ]

    override func setUp() {
        super.setUp()
        category = .large
        announced = []
        stage(width: 390, height: 844)
    }

    private func stage(width: CGFloat, height: CGFloat) {
        host = UIViewController()
        host.view.frame = CGRect(x: 0, y: 0, width: width, height: height)
        screens = AlertScreens(
            host: host,
            textSize: { [unowned self] _ in self.category },
            announce: { [unowned self] in self.announced.append($0) }
        )
    }

    private var shown: SwitchingScreen? { host.view.subviews.compactMap { $0 as? SwitchingScreen }.first }

    private func show(rider: Bool) -> SwitchingScreen? {
        screens.switching(rider: rider)
        shown?.layoutIfNeeded()
        return shown
    }

    /// Keeps the screen as a screenshot in the result bundle.
    private func keep(_ name: String) {
        guard let root = shown else { return XCTFail("no screen for \(name)") }
        let image = UIGraphicsImageRenderer(bounds: root.bounds).image { root.layer.render(in: $0.cgContext) }
        let shot = XCTAttachment(image: image)
        shot.name = "ios-switching-\(name)"
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testTheWordsAndTheirOrder() {
        XCTAssertEqual(SwitchingScreen.words(rider: true), [
            .tag("Rider mode"), .title("Switching to rider mode"), .working("Closing instructor mode"),
        ])
        XCTAssertEqual(SwitchingScreen.words(rider: false), [
            .tag("Instructor mode"), .title("Switching to instructor mode"), .working("Closing rider mode"),
        ])
    }

    func testTheScreenDrawsTheTagThenTheTitleThenWhatIsClosing() {
        let drawn: [(Bool, [String])] = [
            (true, ["\u{25CF}  Rider mode", "Switching to rider mode", "\u{25CB}", "Closing instructor mode"]),
            (false, ["\u{25CF}  Instructor mode", "Switching to instructor mode", "\u{25CB}", "Closing rider mode"]),
        ]
        for (rider, words) in drawn {
            guard let screen = show(rider: rider) else { return XCTFail("no screen") }
            XCTAssertEqual(screen.subviews.compactMap { ($0 as? UILabel)?.text }, words)
            XCTAssertLessThan(screen.tagLine.frame.maxY, screen.title.frame.minY)
            XCTAssertLessThan(screen.title.frame.maxY, screen.said.frame.minY)
            XCTAssertEqual(screen.marker.frame.minY, screen.said.frame.minY)
            XCTAssertLessThan(screen.marker.frame.maxX, screen.said.frame.minX)
            XCTAssertEqual(screen.tagLine.accessibilityLabel, rider ? "Rider mode" : "Instructor mode")
            XCTAssertFalse(screen.marker.isAccessibilityElement)
        }
    }

    func testTheColoursAndFacesAreThePairingScreensInLightAndDarkAppearance() {
        guard let screen = show(rider: true) else { return XCTFail("no screen") }
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            XCTAssertEqual(screen.backgroundColor?.resolvedColor(with: traits), PairingScreenView.stage)
            XCTAssertEqual(screen.tagLine.textColor.resolvedColor(with: traits), PairingScreenView.light2)
            for label in [screen.title, screen.marker, screen.said] {
                XCTAssertEqual(label.textColor.resolvedColor(with: traits), PairingScreenView.light1)
            }
        }
        XCTAssertEqual(screen.tagLine.font.fontName, PairingFonts.textBoldName)
        XCTAssertEqual(screen.title.font.fontName, PairingFonts.numberName)
        XCTAssertEqual(screen.said.font.fontName, PairingFonts.textName)
    }

    func testAScreenReaderIsGivenTheTitleOnceAsTheScreenAppears() {
        let window = UIWindow(frame: host.view.bounds)
        window.addSubview(host.view)
        guard let screen = show(rider: false) else { return XCTFail("no screen") }
        screen.setNeedsLayout()
        screen.layoutIfNeeded()
        XCTAssertEqual(announced.count, 1)
        XCTAssertTrue(announced.first === screen.title)
    }

    /// A start that finishes a switch shows the screen before the app's view is in the window.
    func testAScreenShownBeforeTheViewIsOnScreenGivesTheTitleOnceItIs() {
        guard let screen = show(rider: true) else { return XCTFail("no screen") }
        XCTAssertTrue(announced.isEmpty)
        let window = UIWindow(frame: host.view.bounds)
        window.addSubview(host.view)
        XCTAssertEqual(announced.count, 1)
        XCTAssertTrue(announced.first === screen.title)
        host.view.removeFromSuperview()
        window.addSubview(host.view)
        XCTAssertEqual(announced.count, 1)
    }

    func testTheScreenCoversThePageIsModalAndGoesWhenHidden() {
        guard let screen = show(rider: true) else { return XCTFail("no screen") }
        XCTAssertEqual(screen.frame, host.view.bounds)
        XCTAssertTrue(screen.isUserInteractionEnabled)
        XCTAssertTrue(screen.accessibilityViewIsModal)
        screens.hide()
        XCTAssertTrue(host.view.subviews.isEmpty)
    }

    func testAllOfItStaysInsideTheWindowAtEverySizeAndTextSize() {
        let sizes: [UIContentSizeCategory] = [.extraSmall, .large, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge]
        for (width, height) in Self.windows {
            for rider in [true, false] {
                var usual: CGFloat = 0
                for size in [UIContentSizeCategory.large] + sizes {
                    category = size
                    stage(width: width, height: height)
                    guard let screen = show(rider: rider) else { return XCTFail("no screen") }
                    let spot = "\(Int(width))x\(Int(height)) \(size.rawValue) rider \(rider)"
                    if usual == 0 { usual = screen.title.font.pointSize }
                    XCTAssertGreaterThanOrEqual(screen.title.font.pointSize, usual, spot)
                    let right = width > height ? width / 2 : width - 16
                    for label in [screen.tagLine, screen.title, screen.said] {
                        XCTAssertLessThanOrEqual(label.frame.maxX, right, spot)
                        XCTAssertLessThanOrEqual(label.frame.maxY, height - 16, spot)
                        let need = label.sizeThatFits(CGSize(width: label.frame.width, height: CGFloat.greatestFiniteMagnitude))
                        XCTAssertLessThanOrEqual(need.height, label.frame.height + 0.5, spot)
                        for word in (label.text ?? "").split(separator: " ") {
                            let wide = (String(word) as NSString).size(withAttributes: [.font: label.font as Any]).width
                            XCTAssertLessThanOrEqual(wide, label.frame.width, "\(spot): \(word)")
                        }
                    }
                }
            }
        }
    }

    func testAllOfItKeepsInsideTheSafeArea() {
        let window = UIWindow(frame: host.view.bounds)
        window.rootViewController = host
        host.additionalSafeAreaInsets = UIEdgeInsets(top: 70, left: 30, bottom: 80, right: 0)
        window.isHidden = false
        window.layoutIfNeeded()
        for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            category = size
            guard let screen = show(rider: true) else { return XCTFail("no screen") }
            let insets = screen.safeAreaInsets
            XCTAssertGreaterThanOrEqual(insets.top, 70)
            for label in [screen.tagLine, screen.title, screen.said] {
                XCTAssertGreaterThanOrEqual(label.frame.minX, insets.left + 16 - 0.5, size.rawValue)
                XCTAssertGreaterThanOrEqual(label.frame.minY, insets.top + 16 - 0.5, size.rawValue)
                XCTAssertLessThanOrEqual(label.frame.maxY, screen.bounds.height - insets.bottom - 16 + 0.5, size.rawValue)
            }
        }
        window.isHidden = true
    }

    func testTheTextGrowsWithTheSystemsTextSize() {
        guard let usual = show(rider: true)?.title.font.pointSize else { return XCTFail("no screen") }
        category = .accessibilityExtraExtraExtraLarge
        guard let larger = show(rider: true)?.title.font.pointSize else { return XCTFail("no screen") }
        XCTAssertGreaterThan(larger, usual * 1.3)
    }

    func testTheTagsDotHasAColumnOfItsOwnWhenTheTextIsGrown() {
        stage(width: 320, height: 568)
        guard let usual = show(rider: false) else { return XCTFail("no screen") }
        XCTAssertNil(usual.dot.text)
        XCTAssertEqual(usual.tagLine.text, "\u{25CF}  Instructor mode")
        category = .accessibilityExtraExtraExtraLarge
        guard let screen = show(rider: false) else { return XCTFail("no screen") }
        XCTAssertEqual(screen.dot.text, "\u{25CF}")
        XCTAssertEqual(screen.tagLine.text, "Instructor mode")
        XCTAssertEqual(screen.tagLine.accessibilityLabel, "Instructor mode")
        XCTAssertFalse(screen.dot.isAccessibilityElement)
        XCTAssertLessThan(screen.dot.frame.maxX, screen.tagLine.frame.minX)
        XCTAssertEqual(screen.dot.frame.minY, screen.tagLine.frame.minY)
        XCTAssertEqual(screen.dot.font.pointSize, screen.tagLine.font.pointSize)
    }

    func testEachStateIsKeptAsAScreenshot() {
        let windows: [(String, CGFloat, CGFloat)] = [("", 390, 844), ("-landscape", 844, 390)]
        for (suffix, width, height) in windows {
            for (size, text) in [(UIContentSizeCategory.large, ""), (.accessibilityExtraExtraExtraLarge, "-larger-text")] {
                category = size
                stage(width: width, height: height)
                _ = show(rider: true)
                keep("rider\(text)\(suffix)")
                _ = show(rider: false)
                keep("instructor\(text)\(suffix)")
            }
        }
    }
}
