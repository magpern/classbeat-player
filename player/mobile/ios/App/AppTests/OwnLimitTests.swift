import XCTest
import UIKit
@testable import App

// What is never wrapped has its own limit when the text is grown (docs/design/app.md, issue #1271): the pairing
// code and an e-mail address grow as far as their line holds them, and the other text grows on, below the code.
// Also: a safe area that settles after a grown screen opened keeps what VoiceOver was sent to.
final class OwnLimitTests: XCTestCase {
    private var host: UIViewController!
    private var view: PairingScreenView!
    private var center: NotificationCenter!
    private var category = UIContentSizeCategory.large
    private var told: [Any?] = []
    private let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

    private static let windows: [(CGFloat, CGFloat)] = [
        (390, 844), (844, 390), (360, 640), (640, 360), (375, 667), (320, 568), (568, 320), (768, 1024), (1024, 768),
    ]
    private let code = PairingView.waiting(userCode: "WDJB-MJHT", page: "https://classbeat.test/pair", expiresAt: 600_000)

    private func paired(_ email: String) -> PairingView { .paired(email: email, deviceName: nil, expired: false, notice: nil) }

    override func setUp() {
        super.setUp()
        category = .large
        told = []
        stage(width: 390, height: 844)
    }

    private func stage(width: CGFloat, height: CGFloat) {
        host = UIViewController()
        host.view.frame = CGRect(x: 0, y: 0, width: width, height: height)
        center = NotificationCenter()
        view = PairingScreenView(
            host: host, center: center, reduceMotion: { true }, textSize: { [unowned self] _ in self.category },
            focused: { nil }, announce: { [unowned self] in self.told.append($0) }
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
    private var codeLabel: UILabel? { labels.first { $0.accessibilityIdentifier == "pairing.code" } }

    private func label(_ start: String) -> UILabel? { labels.first { ($0.text ?? "").hasPrefix(start) } }

    private func lines(_ label: UILabel) -> CGFloat {
        let room = CGSize(width: label.bounds.width, height: CGFloat.greatestFiniteMagnitude)
        return (label.sizeThatFits(room).height / label.font.lineHeight).rounded()
    }

    func testTheCodeStaysTheLargestTextAndOnOneLineAtEverySizeAndWidth() {
        let sizes: [UIContentSizeCategory] = [
            .large, .extraLarge, .extraExtraExtraLarge, .accessibilityMedium, .accessibilityExtraLarge, largest,
        ]
        for (width, height) in Self.windows {
            stage(width: width, height: height)
            for size in sizes {
                for returned in [false, true] {
                    category = size
                    show(code, returned: returned)
                    let spot = "\(Int(width))x\(Int(height)) \(size.rawValue) \(returned)"
                    guard let shown = codeLabel else { return XCTFail("no code \(spot)") }
                    XCTAssertLessThanOrEqual(shown.attributedText?.size().width ?? .infinity, shown.bounds.width, spot)
                    for other in labels where !(other === shown) {
                        XCTAssertLessThan(other.font.pointSize, shown.font.pointSize, "\(spot): \(other.text ?? "")")
                    }
                }
            }
        }
    }

    func testTheOtherTextGrowsOnAfterTheCodeHasFilledItsLine() {
        for (width, height) in [(CGFloat(390), CGFloat(844)), (375, 667), (360, 640)] {
            stage(width: width, height: height)
            category = .large
            show(code)
            let title = label("Pair this phone")?.font.pointSize ?? 0
            let usual = codeLabel?.font.pointSize ?? 0
            category = largest
            show(code)
            let spot = "\(Int(width))x\(Int(height))"
            guard let shown = codeLabel, let grown = label("Pair this phone")?.font.pointSize else { return XCTFail("no code \(spot)") }
            XCTAssertGreaterThan(shown.font.pointSize, usual, spot)
            XCTAssertGreaterThan(grown / title, shown.font.pointSize / usual * 1.04, spot)
            // As large as its line holds: a step larger, it is wider.
            XCTAssertGreaterThan((shown.attributedText?.size().width ?? 0) / 0.95, shown.bounds.width, spot)
        }
    }

    func testAnAddressIsKeptWholeAndTheOtherTextGrowsAsWithAShortOne() {
        let long = "anna-lena@ride.test"
        for (width, height) in Self.windows {
            stage(width: width, height: height)
            let spot = "\(Int(width))x\(Int(height))"
            category = .large
            show(paired(long))
            let usual = label("Paired as")?.font.pointSize ?? 0
            category = largest
            show(paired("a@b.test"))
            let title = label("This phone is paired")?.font.pointSize ?? 0
            show(paired(long))
            XCTAssertEqual(label("This phone is paired")?.font.pointSize ?? 0, title, accuracy: 0.01, spot)
            guard let said = label("Paired as"), let own = labels.first(where: { ($0.text ?? "").hasSuffix(long) }) else {
                return XCTFail("no address \(spot)")
            }
            XCTAssertEqual(lines(own), 1, spot)
            XCTAssertGreaterThanOrEqual(own.font.pointSize, usual - 0.01, spot)
            XCTAssertLessThanOrEqual(own.font.pointSize, said.font.pointSize + 0.01, spot)
            XCTAssertGreaterThan(said.font.pointSize, usual, spot)
        }
    }

    func testAnAddressTooLongForItsLineKeepsTheUsualSizeAndTheOtherTextGrows() {
        let email = "a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"
        show(paired(email))
        let usual = label("Paired as")?.font.pointSize ?? 0
        category = largest
        show(paired(email))
        XCTAssertGreaterThan(label("Paired as")?.font.pointSize ?? 0, usual * 1.3)
        XCTAssertEqual(label("a.very")?.font.pointSize ?? 0, usual, accuracy: 0.01)
        let row = label("a.very")?.superview
        XCTAssertEqual(row?.accessibilityLabel, "Paired as " + email)
        XCTAssertEqual(row?.isAccessibilityElement, true)
        // The same words set in place change nothing.
        let screen = PairingScreenModel.screen(paired(email), now: 0, returned: false, instructor: false)
        XCTAssertTrue(view.retext(screen))
        layOut()
        XCTAssertEqual(label("a.very")?.font.pointSize ?? 0, usual, accuracy: 0.01)
    }

    /// A page built while the app is away is hidden, and fitted all the same.
    func testAPageBuiltWhileTheAppIsAwayIsFittedToo() {
        category = largest
        show(code)
        let size = codeLabel?.font.pointSize ?? 0
        center.post(name: UIApplication.willResignActiveNotification, object: nil)
        show(code)
        XCTAssertTrue(view.concealed)
        XCTAssertEqual(codeLabel?.font.pointSize ?? 0, size, accuracy: 0.01)
    }

    private func inWindow(_ body: (UIWindow) -> Void) {
        let window = UIWindow(frame: host.view.bounds)
        window.rootViewController = host
        window.isHidden = false
        window.layoutIfNeeded()
        body(window)
        window.isHidden = true
    }

    func testASafeAreaThatSettlesAfterOpeningKeepsTheKeyVoiceOverWasSentTo() {
        category = largest
        inWindow { window in
            show(.unpaired(notice: .saveFailed))
            let key = view.initialFocus
            let top = view.shown?.safeAreaInsets.top ?? 0
            host.additionalSafeAreaInsets = UIEdgeInsets(top: 50, left: 0, bottom: 30, right: 0)
            window.layoutIfNeeded()
            layOut()
            XCTAssertGreaterThanOrEqual(view.shown?.safeAreaInsets.top ?? 0, top + 50)
            XCTAssertNotNil(key?.superview)
            XCTAssertTrue(view.initialFocus === key)
            XCTAssertTrue(told.isEmpty)
        }
    }

    /// Where the text no longer fits, the page is built anew: VoiceOver, on its way to the old key, is sent to the new.
    func testAPageBuiltAnewBeforeVoiceOverArrivedSendsItToTheSameKey() {
        category = largest
        inWindow { window in
            show(code)
            let key = view.initialFocus
            // The code still fits at its usual size, but no longer at the one it has grown to.
            for sides in [CGFloat(10), 25] {
                host.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: sides, bottom: 0, right: sides)
                window.layoutIfNeeded()
                layOut()
                XCTAssertFalse(view.initialFocus === key)
                XCTAssertTrue(told.last.flatMap { $0 } as? UIButton === view.initialFocus)
                XCTAssertEqual(view.initialFocus?.title(for: .normal), key?.title(for: .normal))
                guard let shown = codeLabel else { return XCTFail("no code") }
                XCTAssertLessThanOrEqual(shown.attributedText?.size().width ?? .infinity, shown.bounds.width)
            }
        }
    }

    /// The row of the line with the address, and its two labels, the hidden one too.
    private func addressRow() -> (row: UIStackView, said: UILabel, own: UILabel)? {
        let rows = all(view.shown).compactMap { $0 as? UIStackView }
        guard let row = rows.first(where: { ($0.accessibilityLabel ?? "").hasPrefix("Paired as") }),
              let said = row.arrangedSubviews.first as? UILabel, let own = row.arrangedSubviews.last as? UILabel else { return nil }
        return (row, said, own)
    }

    /// What a screen reader is told: the line as it was, in one stop.
    private func assertOneStop(_ email: String, _ row: UIStackView, _ said: UILabel, _ own: UILabel) {
        XCTAssertTrue(row.isAccessibilityElement)
        XCTAssertEqual(row.accessibilityLabel, "Paired as " + email)
        XCTAssertFalse(said.isAccessibilityElement)
        XCTAssertFalse(own.isAccessibilityElement)
    }

    func testAShortAddressStaysBesideItsWordsAndALongOneHasALineOfItsOwnAtTheDefaultSize() {
        show(paired("a@b.test"))
        guard let short = addressRow() else { return XCTFail("no row") }
        XCTAssertEqual(short.said.text, "Paired as a@b.test")
        XCTAssertEqual(lines(short.said), 1)
        XCTAssertTrue(short.own.isHidden)
        assertOneStop("a@b.test", short.row, short.said, short.own)

        // Wide enough for the address at its usual size, and too narrow for the words beside it.
        stage(width: 420, height: 844)
        let email = "anna-lena@cycling.example"
        show(paired(email))
        guard let long = addressRow() else { return XCTFail("no row") }
        XCTAssertEqual(long.said.text, "Paired as")
        XCTAssertFalse(long.own.isHidden)
        XCTAssertEqual(long.own.text, email)
        XCTAssertEqual(lines(long.own), 1)
        XCTAssertEqual(long.own.font.pointSize, long.said.font.pointSize, accuracy: 0.01)
        XCTAssertGreaterThanOrEqual(long.own.frame.minY, long.said.frame.maxY - 0.5)
        assertOneStop(email, long.row, long.said, long.own)
    }

    func testAVeryLongAddressBreaksBeforeTheAtSignAtEverySize() {
        let email = "head.instructor@studio-cycling.example"
        for size in [UIContentSizeCategory.large, .extraExtraExtraLarge, largest] {
            category = size
            show(paired(email))
            guard let line = addressRow() else { return XCTFail("no row \(size.rawValue)") }
            XCTAssertEqual(line.said.text, "Paired as", size.rawValue)
            XCTAssertEqual(line.own.text, "head.instructor\n@studio-cycling.example", size.rawValue)
            XCTAssertEqual(lines(line.own), 2, size.rawValue)
            assertOneStop(email, line.row, line.said, line.own)
        }
    }

    func testAPartThatDoesNotFitIsBrokenInsideAndNothingElseIsPutIn() {
        let email = "a.very.long.name.of.an.instructor.somewhere.near.the.river@a-cycling-club-with-a-long-name.example.test"
        for size in [UIContentSizeCategory.large, largest] {
            category = size
            show(paired(email))
            guard let line = addressRow() else { return XCTFail("no row \(size.rawValue)") }
            let parts = (line.own.text ?? "").split(separator: "\n").map { String($0) }
            XCTAssertEqual(parts.joined(), email, size.rawValue)
            let at = parts.firstIndex { $0.hasPrefix("@") } ?? 0
            XCTAssertGreaterThan(at, 1, "\(parts)")
            XCTAssertGreaterThan(parts.count, at + 1, "\(parts)")
            // Every line is one the label holds: it breaks none of them again.
            XCTAssertEqual(lines(line.own), CGFloat(parts.count), "\(parts)")
        }
    }

    func testAnAddressGoesBackBesideItsWordsInAWiderWindow() {
        let email = "anna-lena@cycling.example"
        stage(width: 420, height: 844)
        show(paired(email))
        XCTAssertEqual(addressRow()?.own.isHidden, false)
        host.view.frame = CGRect(x: 0, y: 0, width: 844, height: 844)
        view.shown?.frame = host.view.bounds
        view.shown?.setNeedsLayout()
        layOut()
        XCTAssertEqual(addressRow()?.said.text, "Paired as " + email)
        XCTAssertEqual(addressRow()?.own.isHidden, true)
    }

    func testWordsSetInPlaceAtTheDefaultSizeAreBrokenForTheirAddress() {
        let email = "head.instructor@studio-cycling.example"
        show(paired("a@b.test"))
        for next in [email, email, "a@b.test"] {
            XCTAssertTrue(view.retext(PairingScreenModel.screen(paired(next), now: 0, returned: false, instructor: false)))
            layOut()
            XCTAssertEqual(addressRow()?.said.text, next == email ? "Paired as" : "Paired as " + next)
            XCTAssertEqual(addressRow()?.own.text ?? "", next == email ? "head.instructor\n@studio-cycling.example" : "")
            XCTAssertEqual(addressRow()?.row.accessibilityLabel, "Paired as " + next)
        }
    }

    // The same cases as Android's AddressBreaksTest.
    func testWhereAnAddressTooLongForALineIsBroken() {
        func broken(_ address: String, _ most: Int) -> [String] {
            PairingScreenView.addressLines(address) { $0.count <= most }
        }
        XCTAssertEqual(broken("anna@example.test", 13), ["anna", "@example.test"])
        XCTAssertEqual(broken("a.very.long.name@x.test", 8), ["a.very", ".long", ".name", "@x.test"])
        XCTAssertEqual(broken("anna-lena_berg@x.test", 7), ["anna-", "lena_", "berg", "@x.test"])
        XCTAssertEqual(broken("abcdefghij@x.test", 4), ["abcd", "efgh", "ij", "@x", ".tes", "t"])
        XCTAssertEqual(broken("one@two@x.test", 9), ["one@two", "@x.test"])
        XCTAssertEqual(broken("a@@x", 3), ["a@", "@x"])
        XCTAssertEqual(broken("ab\u{1F6B2}cd@x", 2), ["ab", "\u{1F6B2}c", "d", "@x"])
        XCTAssertEqual(broken("a\u{1F6B2}b@c", 0), ["a", "\u{1F6B2}", "b", "@", "c"])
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

    /// For the design review: the paired screen with a long address and a very long one; the window, and the whole
    /// page where it scrolls.
    func testThePairedScreenWithALongAddressIsKeptAsAScreenshot() {
        let addresses = [
            ("long", "anna-lena.svensson@cycling.example"),
            ("very-long", "a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"),
        ]
        for (size, suffix) in [(UIContentSizeCategory.large, ""), (largest, "-larger-text")] {
            category = size
            for (width, height) in [(CGFloat(390), CGFloat(844)), (844, 390)] {
                for (name, email) in addresses {
                    stage(width: width, height: height)
                    show(paired(email))
                    let spot = "ios-pair-paired-\(name)-address-\(Int(width))x\(Int(height))\(suffix)"
                    guard let root = view.shown, let scroll = all(root).compactMap({ $0 as? UIScrollView }).first else {
                        return XCTFail("no screen for \(spot)")
                    }
                    keep(spot, root)
                    if scroll.contentSize.height > scroll.bounds.height, let page = scroll.subviews.compactMap({ $0 as? UIStackView }).first {
                        keep("\(spot)-whole", page)
                    }
                }
            }
        }
    }
}
