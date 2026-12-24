import XCTest
import UIKit
@testable import App

// What the tests of a turned phone or tablet share (issue #1294): the native screens over a page of any size, the
// turn itself, and what is drawn, to compare a turned screen with one opened that way up.
class TurnCase: XCTestCase {
    var host: UIViewController!
    var pairing: PairingScreenView!
    var screens: AlertScreens!
    var center: NotificationCenter!
    var category = UIContentSizeCategory.large
    var focus: Any?
    var told: [Any?] = []
    var pressed: [PairingScreenModel.Action] = []
    let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

    /// A phone, the smallest phone and a tablet, each way up.
    static let windows = [(390, 844), (844, 390), (320, 568), (568, 320), (768, 1024), (1024, 768)].map { CGSize(width: $0.0, height: $0.1) }
    let code = PairingView.waiting(userCode: "BCDF-GHJK", page: "https://classbeat.test/pair", expiresAt: 600_000)

    override func setUp() {
        super.setUp()
        category = .large
        focus = nil
    }

    func stage(_ size: CGSize) {
        host = UIViewController()
        host.view.frame = CGRect(origin: .zero, size: size)
        center = NotificationCenter()
        told = []
        pressed = []
        pairing = PairingScreenView(
            host: host, center: center, reduceMotion: { true }, textSize: { [unowned self] _ in self.category },
            focused: { [unowned self] in self.focus }, announce: { [unowned self] in self.told.append($0) }
        )
        screens = AlertScreens(host: host, textSize: { [unowned self] _ in self.category }, announce: { _ in })
    }

    func pair(_ state: PairingView, returned: Bool = false, now: Int = 0) {
        pairing.show(PairingScreenModel.screen(state, now: now, returned: returned, instructor: false)) { [unowned self] in self.pressed.append($0) }
    }

    /// The native screen over the page.
    var root: UIView? { host.view.subviews.last }

    func layOut() {
        root?.layoutIfNeeded()
        root?.layoutIfNeeded()
    }

    func turn(_ size: CGSize) {
        host.view.frame = CGRect(origin: .zero, size: size)
        layOut()
    }

    func turned(_ size: CGSize) -> CGSize { CGSize(width: size.height, height: size.width) }

    func all(_ view: UIView?) -> [UIView] {
        guard let view, !view.isHidden else { return [] }
        return [view] + view.subviews.flatMap { all($0) }
    }

    var labels: [UILabel] { all(root).compactMap { $0 as? UILabel } }
    var buttons: [UIButton] { all(root).compactMap { $0 as? UIButton } }
    var scroll: UIScrollView? { all(root).compactMap { $0 as? UIScrollView }.first }

    func label(_ start: String) -> UILabel? { labels.first { ($0.text ?? "").hasPrefix(start) } }

    /// Every text and key under `view`: its place in `ground`, its words, face, size and lines, and what scrolls.
    func drawn(_ view: UIView?, in ground: UIView?) -> [String] {
        all(view).compactMap { item in
            let said: String
            if let label = item as? UILabel {
                guard let words = label.text, !words.isEmpty else { return nil }
                said = "\(words) \(label.font.fontName) \(cut(label.font.pointSize)) \(label.numberOfLines)"
            } else if let key = item as? UIButton {
                said = "key \(key.title(for: .normal) ?? "")"
            } else if let scroll = item as? UIScrollView {
                said = "page \(cut(scroll.contentSize.width)) \(cut(scroll.contentSize.height))"
            } else {
                return nil
            }
            let box = item.convert(item.bounds, to: ground)
            return said + " at " + [box.minX, box.minY, box.width, box.height].map { cut($0) }.joined(separator: " ")
        }
    }

    /// To a hundredth of a point, so the last bits of a sum count for nothing.
    func cut(_ value: CGFloat) -> String { "\((value * 100).rounded() / 100)" }

    /// The first thing that differs, since the whole of two screens is too long to read.
    func assertSame(_ now: [String], _ expected: [String], _ spot: String) {
        XCTAssertEqual(now.count, expected.count, spot)
        if let (got, should) = zip(now, expected).first(where: { $0 != $1 }) { XCTAssertEqual(got, should, spot) }
    }

    func opened(_ size: CGSize, _ put: () -> Void) -> [String] {
        stage(size)
        put()
        layOut()
        return drawn(root, in: root)
    }
}
