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

    /// Every text and key under `view`, and what scrolls: what it is (its words, face and size), and its box in `ground`.
    func drawn(_ view: UIView?, in ground: UIView?) -> [(what: String, box: [CGFloat])] {
        all(view).compactMap { item in
            let what: String
            var box = item.convert(item.bounds, to: ground)
            if let label = item as? UILabel {
                guard let words = label.text, !words.isEmpty else { return nil }
                what = "\(words) \(label.font.fontName) \((label.font.pointSize * 100).rounded() / 100)"
            } else if let key = item as? UIButton {
                what = "key \(key.title(for: .normal) ?? "")"
            } else if let scroll = item as? UIScrollView {
                what = "page"
                box.size = scroll.contentSize
            } else {
                return nil
            }
            return (what, [box.minX, box.minY, box.width, box.height])
        }
    }

    /// The first thing that is not the same in the two, or nil. A box may be off by a point: the system rounds a text's
    /// height to the display's pixels, up or down by the sizes it had before.
    func difference(_ now: [(what: String, box: [CGFloat])], _ expected: [(what: String, box: [CGFloat])]) -> String? {
        if let (got, should) = zip(now, expected).first(where: { got, should in
            got.what != should.what || zip(got.box, should.box).contains { abs($0 - $1) > 1 }
        }) { return "\(got) is not \(should)" }
        return now.count == expected.count ? nil : "\(now.count) things are not \(expected.count)"
    }

    func opened(_ size: CGSize, _ put: () -> Void) -> [(what: String, box: [CGFloat])] {
        stage(size)
        put()
        layOut()
        return drawn(root, in: root)
    }
}
