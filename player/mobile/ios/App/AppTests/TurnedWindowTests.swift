import XCTest
import UIKit
@testable import App

// Native screens turned in a window on the screen (issue #1294): the pairing screen with a notch's safe area, and the
// questions, which are the system's own alerts.
final class TurnedWindowTests: TurnCase {
    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func openWindow(_ size: CGSize, _ insets: UIEdgeInsets) throws {
        window?.isHidden = true
        stage(size)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = UIWindow(windowScene: try XCTUnwrap(scenes.first))
        window.rootViewController = host
        if #available(iOS 17.0, *) { window.traitOverrides.preferredContentSizeCategory = category }
        window.isHidden = false
        // The page behind has the keyboard up, and an alert makes room for it.
        scenes.flatMap { $0.windows }.forEach { $0.endEditing(true) }
        self.window = window
        become(size, insets)
    }

    private func become(_ size: CGSize, _ insets: UIEdgeInsets) {
        window?.frame = CGRect(origin: .zero, size: size)
        window?.layoutIfNeeded()
        // What the simulator's own window adds is taken off, in one step as a real turn has one.
        let now = host.view.safeAreaInsets
        let ours = host.additionalSafeAreaInsets
        host.additionalSafeAreaInsets = UIEdgeInsets(
            top: insets.top - now.top + ours.top, left: insets.left - now.left + ours.left,
            bottom: insets.bottom - now.bottom + ours.bottom, right: insets.right - now.right + ours.right
        )
        window?.layoutIfNeeded()
        layOut()
    }

    func testAPhoneWithANotchIsAsOneOpenedThatWay() throws {
        let upright = (CGSize(width: 393, height: 852), UIEdgeInsets(top: 59, left: 0, bottom: 34, right: 0))
        let sideways = (CGSize(width: 852, height: 393), UIEdgeInsets(top: 0, left: 59, bottom: 21, right: 59))
        for text in [UIContentSizeCategory.large, largest] {
            category = text
            for (from, to) in [(upright, sideways), (sideways, upright)] {
                try openWindow(to.0, to.1)
                pair(code)
                layOut()
                XCTAssertEqual(root?.safeAreaInsets, to.1)
                let expected = drawn(root, in: root)
                try openWindow(from.0, from.1)
                pair(code)
                layOut()
                let keys = buttons
                become(to.0, to.1)
                XCTAssertNil(difference(drawn(root, in: root), expected), "to \(Int(to.0.width)) wide, \(text.rawValue)")
                XCTAssertTrue(buttons.elementsEqual(keys) { $0 === $1 })
                XCTAssertTrue(told.isEmpty)
            }
        }
    }

    private func wait(_ done: () -> Bool) {
        let deadline = Date().addingTimeInterval(Patience.seconds)
        while Date() < deadline, !done() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    }

    /// The question that shows, once the system has put it up.
    private func question(_ put: () -> Void) throws -> UIAlertController {
        let guide = host.view.keyboardLayoutGuide
        window?.layoutIfNeeded()
        wait { guide.layoutFrame.height <= self.host.view.safeAreaInsets.bottom + 1 }
        put()
        let alert = try XCTUnwrap(host.presentedViewController as? UIAlertController)
        wait { alert.view.window != nil && !alert.isBeingPresented }
        window?.layoutIfNeeded()
        return alert
    }

    /// The questions are the system's alerts: right already, and still open after a turn.
    func testTheQuestionsAreAsOnesOpenedThatWayAndStayOpen() throws {
        continueAfterFailure = false
        UIView.setAnimationsEnabled(false)
        defer { UIView.setAnimationsEnabled(true) }
        let asks: [(String, () -> Void)] = [
            ("no passcode", { self.screens.noLock {} }),
            ("rider question", { self.screens.riderQuestion(stay: {}, switch: {}) }),
            ("unpair question", { self.screens.unpairQuestion(stay: {}, unpair: {}) }),
        ]
        for text in [UIContentSizeCategory.large, largest] {
            category = text
            for (name, put) in asks {
                for size in [Self.windows[0], Self.windows[1], Self.windows[4], Self.windows[5]] {
                    try openWindow(turned(size), .zero)
                    let there = try question(put)
                    let expected = drawn(there.view, in: window)
                    XCTAssertFalse(expected.isEmpty, name)
                    screens.hide()
                    try openWindow(size, .zero)
                    let alert = try question(put)
                    XCTAssertNotNil(difference(drawn(alert.view, in: window), expected), "\(name): the two shapes differ")
                    become(turned(size), .zero)
                    wait { self.difference(self.drawn(alert.view, in: self.window), expected) == nil }
                    XCTAssertNil(difference(drawn(alert.view, in: window), expected), "\(name) from \(Int(size.width)) wide, \(text.rawValue)")
                    XCTAssertTrue(host.presentedViewController === alert, name)
                    screens.hide()
                }
            }
        }
    }
}
