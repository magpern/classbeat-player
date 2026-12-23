import XCTest
import UIKit
import Capacitor
@testable import App

// The native pairing screen at the system's text size (issue #1263, docs/design/app.md): the text grows by one
// factor as far as no word is broken or cut, the page scrolls when it must, and it keeps inside the safe area.
// At the default size nothing scrolls. The largest size is kept as screenshots. Also the launch screen's and
// the web view's colour (the app's black stage).
final class PairingTextSizeTests: XCTestCase {
    private var host: UIViewController!
    private var view: PairingScreenView!
    private var category = UIContentSizeCategory.large
    /// What a screen reader is on, and what it was taken to.
    private var focus: Any?
    private var told: [Any?] = []
    private let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

    /// The phones each way up, down to the smallest iOS 16 runs on, and a tablet.
    private static let windows: [(CGFloat, CGFloat)] = [
        (390, 844), (844, 390), (360, 640), (640, 360), (375, 667), (667, 375), (320, 568), (568, 320), (768, 1024), (1024, 768),
    ]

    private var states: [(String, PairingView)] {
        [
            ("asking", .starting),
            ("code", .waiting(userCode: "BCDF-GHJK", page: "https://classbeat.test/pair", expiresAt: 600_000)),
            ("paired", .paired(email: "rider@classbeat.test", deviceName: nil, expired: false, notice: nil)),
            ("plate", .unpaired(notice: .saveFailed)),
            ("plate-long", .unpaired(notice: .noKeychain)),
        ]
    }

    override func setUp() {
        super.setUp()
        category = .large
        focus = nil
        told = []
        stage(width: 390, height: 844)
    }

    private func stage(width: CGFloat, height: CGFloat) {
        host = UIViewController()
        host.view.frame = CGRect(x: 0, y: 0, width: width, height: height)
        view = PairingScreenView(
            host: host, center: NotificationCenter(), reduceMotion: { true }, textSize: { [unowned self] _ in self.category },
            focused: { [unowned self] in self.focus }, announce: { [unowned self] in self.told.append($0) }
        )
    }

    private func show(_ pairing: PairingView, returned: Bool = false) {
        view.show(PairingScreenModel.screen(pairing, now: 0, returned: returned, instructor: false)) { _ in }
        layOut()
    }

    private func layOut() {
        view.shown?.layoutIfNeeded()
        view.shown?.layoutIfNeeded()
    }

    private func all(_ root: UIView?) -> [UIView] {
        guard let root else { return [] }
        return [root] + root.subviews.flatMap { all($0) }
    }

    private var labels: [UILabel] { all(view.shown).compactMap { $0 as? UILabel }.filter { !$0.isHidden } }
    private var buttons: [UIButton] { all(view.shown).compactMap { $0 as? UIButton } }
    private var scroll: UIScrollView? { all(view.shown).compactMap { $0 as? UIScrollView }.first }

    /// How many lines a label of this font gives `word` at this width: more than one breaks it.
    private func lines(of word: String, in label: UILabel) -> CGFloat {
        let probe = UILabel()
        probe.font = label.font
        probe.numberOfLines = 0
        probe.text = word
        let room = CGSize(width: label.bounds.width, height: CGFloat.greatestFiniteMagnitude)
        return (probe.sizeThatFits(room).height / label.font.lineHeight).rounded()
    }

    /// No word wider than its line (an address may break after "/"), and no label lower than its lines.
    private func assertWhole(_ spot: String) {
        XCTAssertFalse(labels.isEmpty, spot)
        for label in labels {
            let words = label.text ?? ""
            if label.numberOfLines == 1 {
                XCTAssertLessThanOrEqual(label.attributedText?.size().width ?? .infinity, label.bounds.width, "\(spot): \(words)")
                continue
            }
            for part in words.split(whereSeparator: { $0 == " " || $0 == "/" || $0 == "-" }) {
                XCTAssertEqual(lines(of: String(part), in: label), 1, "\(spot): \(part)")
            }
            let need = label.sizeThatFits(CGSize(width: label.bounds.width, height: CGFloat.greatestFiniteMagnitude)).height
            XCTAssertLessThanOrEqual(need, label.bounds.height + 0.5, "\(spot): \(words)")
        }
    }

    func testAtTheDefaultSizeNothingScrollsAndASmallerSizeChangesNothing() {
        for (width, height) in Self.windows where width >= 360 && height >= 360 {
            stage(width: width, height: height)
            for (name, pairing) in states {
                let spot = "\(Int(width))x\(Int(height)) \(name)"
                category = .large
                show(pairing, returned: true)
                let usual = labels.map { $0.convert($0.bounds, to: view.shown) }
                XCTAssertLessThanOrEqual(scroll?.contentSize.height ?? .infinity, scroll?.bounds.height ?? 0, spot)
                category = .extraSmall
                show(pairing, returned: true)
                XCTAssertEqual(labels.map { $0.convert($0.bounds, to: view.shown) }, usual, spot)
            }
        }
    }

    func testAtTheLargestSizeNoWordIsBrokenAndEveryKeyIsReached() {
        var scrolled = 0
        category = largest
        for (width, height) in Self.windows {
            stage(width: width, height: height)
            for (name, pairing) in states {
                for returned in [false, true] {
                    show(pairing, returned: returned)
                    let spot = "\(Int(width))x\(Int(height)) \(name)"
                    assertWhole(spot)
                    guard let scroll else { XCTFail("no scroll \(spot)"); continue }
                    if scroll.contentSize.height > scroll.bounds.height { scrolled += 1 }
                    let items: [UIView] = labels + buttons
                    for item in items {
                        let box = item.convert(item.bounds, to: scroll)
                        XCTAssertGreaterThanOrEqual(box.minX, -0.5, spot)
                        XCTAssertLessThanOrEqual(box.maxX, scroll.bounds.width + 0.5, spot)
                        XCTAssertLessThanOrEqual(box.maxY, max(scroll.contentSize.height, scroll.bounds.height) + 0.5, spot)
                    }
                    for key in buttons { XCTAssertGreaterThanOrEqual(key.frame.height, PairingScreenView.Sizes.touch, spot) }
                }
            }
        }
        XCTAssertGreaterThan(scrolled, 0, "some screen needs a scroll, so this measures one")
    }

    func testEveryTextTakesOneFactor() {
        for (width, height) in Self.windows {
            stage(width: width, height: height)
            for (name, pairing) in states {
                let spot = "\(Int(width))x\(Int(height)) \(name)"
                category = .large
                show(pairing, returned: true)
                let usual = labels.map { (words: $0.text ?? "", size: $0.font.pointSize) }
                category = largest
                show(pairing, returned: true)
                // The code and an address have their own limit (OwnLimitTests).
                let shared = labels.filter { $0.numberOfLines != 1 && !($0.text ?? "").hasPrefix("rider@") }
                // Grown, the tag is two labels, its dot and its words; both come from the one tag line. So may the
                // line with the address be: its words are the first of the line's.
                let factors: [CGFloat] = shared.compactMap { label in
                    let words = label.text ?? ""
                    let base = usual.first { $0.words == words } ?? usual.first { $0.words.hasPrefix(words == "Paired as" ? words : "\u{25CF}") }
                    return base.map { label.font.pointSize / $0.size }
                }
                XCTAssertEqual(factors.count, shared.count, spot)
                for factor in factors { XCTAssertEqual(factor, factors[0], accuracy: 0.02, spot) }
                XCTAssertGreaterThanOrEqual(factors[0], 0.99, spot)
                XCTAssertLessThanOrEqual(factors[0], PairingScreenView.growth(largest) + 0.01, spot)
            }
        }
    }

    func testTheTextGrowsWithTheSystemsTextSize() {
        show(.unpaired(notice: .saveFailed))
        let usual = labels.map { $0.font.pointSize }.max() ?? 0
        category = .extraExtraExtraLarge
        show(.unpaired(notice: .saveFailed))
        XCTAssertGreaterThan(labels.map { $0.font.pointSize }.max() ?? 0, usual * 1.2)
    }

    func testTheTagsDotHasAColumnOfItsOwnWhenTheTextIsGrown() {
        stage(width: 320, height: 568)
        show(.starting)
        XCTAssertNil(labels.first { $0.text == "\u{25CF}" })
        category = largest
        show(.starting)
        guard let dot = labels.first(where: { $0.text == "\u{25CF}" }), let row = dot.superview as? UIStackView,
              let said = row.arrangedSubviews.last as? UILabel else { return XCTFail("no dot column") }
        XCTAssertGreaterThanOrEqual(said.frame.minX, dot.frame.maxX)
        XCTAssertLessThan(said.frame.minY, dot.frame.maxY)
        XCTAssertTrue(row.isAccessibilityElement)
        XCTAssertEqual(row.accessibilityLabel, said.text)
    }

    /// The page is built anew when the text size changes: a screen reader goes back to what it was on.
    func testAScreenReaderIsTakenBackToItsElementAfterARebuild() {
        category = largest
        show(.unpaired(notice: .saveFailed))
        guard let key = buttons.last else { return XCTFail("no key") }
        focus = key
        category = .extraExtraExtraLarge
        view.shown?.setNeedsLayout()
        layOut()
        XCTAssertEqual(told.count, 1)
        let back = told.first.flatMap { $0 } as? UIButton
        XCTAssertFalse(back === key)
        XCTAssertEqual(back?.title(for: .normal), key.title(for: .normal))
        XCTAssertTrue(back === buttons.last)
    }

    /// The setting can change while a screen shows.
    func testAChangeOfTheTextSizeLaysTheScreenOutAgain() {
        show(.unpaired(notice: .saveFailed))
        let usual = labels.map { $0.font.pointSize }.max() ?? 0
        category = largest
        view.shown?.setNeedsLayout()
        layOut()
        XCTAssertGreaterThan(labels.map { $0.font.pointSize }.max() ?? 0, usual * 1.2)
        XCTAssertNotNil(view.initialFocus?.superview)
        XCTAssertEqual(all(view.shown).filter { $0 is UIScrollView }.count, 1)
    }

    func testGrownTextKeepsInsideTheSafeArea() {
        let window = UIWindow(frame: host.view.bounds)
        window.rootViewController = host
        host.additionalSafeAreaInsets = UIEdgeInsets(top: 70, left: 0, bottom: 80, right: 0)
        window.isHidden = false
        window.layoutIfNeeded()
        category = largest
        show(.unpaired(notice: .noKeychain))
        guard let root = view.shown, let scroll else { return XCTFail("no screen") }
        XCTAssertGreaterThanOrEqual(root.safeAreaInsets.top, 70)
        let box = scroll.frame
        XCTAssertGreaterThanOrEqual(box.minY, root.safeAreaInsets.top - 0.5)
        XCTAssertLessThanOrEqual(box.maxY, root.bounds.height - root.safeAreaInsets.bottom + 0.5)
        window.isHidden = true
    }

    private func keep(_ name: String, _ shot: UIView) {
        // The page has no ground of its own: the stage is drawn under it.
        let image = UIGraphicsImageRenderer(bounds: shot.bounds).image {
            PairingScreenView.stage.setFill()
            $0.fill(shot.bounds)
            shot.layer.render(in: $0.cgContext)
        }
        let kept = XCTAttachment(image: image)
        kept.name = name
        kept.lifetime = .keepAlways
        add(kept)
    }

    /// For the design review: the window, and the whole page where it scrolls.
    func testTheLargestSizeIsKeptAsScreenshots() {
        category = largest
        for (width, height) in [(CGFloat(390), CGFloat(844)), (844, 390), (320, 568), (568, 320)] {
            stage(width: width, height: height)
            for (name, pairing) in states {
                show(pairing)
                let spot = "ios-pair-\(name)-\(Int(width))x\(Int(height))-larger-text"
                guard let root = view.shown, let scroll else { XCTFail("no screen for \(spot)"); continue }
                keep(spot, root)
                if scroll.contentSize.height > scroll.bounds.height, let page = scroll.subviews.compactMap({ $0 as? UIStackView }).first {
                    keep("\(spot)-whole", page)
                }
            }
        }
    }

    /// The launch screen and the web view start in the app's black stage, not the system's white.
    func testTheLaunchScreenAndTheWebViewStartInTheAppsBackground() {
        let launch = Bundle.main.object(forInfoDictionaryKey: "UILaunchScreen") as? NSDictionary
        XCTAssertEqual(launch?["UIColorName"] as? String, "Stage")
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let colour = UIColor(named: "Stage")?.resolvedColor(with: traits)
            var white: CGFloat = 1
            var alpha: CGFloat = 0
            XCTAssertEqual(colour?.getWhite(&white, alpha: &alpha), true)
            XCTAssertEqual(white, 0)
            XCTAssertEqual(alpha, 1)
        }
        XCTAssertEqual(WebViewFactory.descriptor().backgroundColor, UIColor.black)
        let web: UIView = WebViewFactory.makeDisplay(frame: .zero)
        XCTAssertFalse(web.isOpaque)
        XCTAssertEqual(web.backgroundColor, UIColor.black)
    }
}
