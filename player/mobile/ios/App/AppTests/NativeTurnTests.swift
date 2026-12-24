import XCTest
import UIKit
@testable import App

// The phone or tablet is turned while a native screen of ours is open (issue #1294): the screen is then as one
// opened that way up, with the same views, so no press is lost and VoiceOver stays where it is. The pairing
// screen in every state, and the switching screen. TurnedWindowTests has the safe area and the system's alerts.
final class NativeTurnTests: TurnCase {
    private static let upright = windows.filter { $0.height > $0.width }

    /// `put`'s screen opened at `size` and turned there and back, and opened turned and turned to `size`.
    private func assertItTurns(_ size: CGSize, _ spot: String, _ put: () -> Void) {
        let place = "\(spot), \(Int(size.width))x\(Int(size.height)), \(category.rawValue)"
        let upright = opened(size, put)
        XCTAssertFalse(upright.isEmpty, place)
        turn(turned(size))
        let now = drawn(root, in: root)
        turn(size)
        XCTAssertNil(difference(drawn(root, in: root), upright), place + ", turned and back")
        let sideways = opened(turned(size), put)
        XCTAssertNotNil(difference(upright, sideways), "\(place): the two shapes differ, so this measures something")
        XCTAssertNil(difference(now, sideways), place + ", turned sideways")
        turn(size)
        XCTAssertNil(difference(drawn(root, in: root), upright), place + ", opened sideways and turned upright")
    }

    private var pairings: [(String, PairingView, Bool)] {
        [
            ("asking", .starting, false), ("code", code, false), ("code, returned", code, true),
            ("paired", paired("rider@classbeat.test"), false),
            ("paired, long address", paired("anna-lena.svensson@cycling.example"), false),
            ("plate", .unpaired(notice: .saveFailed), false), ("long plate", .unpaired(notice: .noKeychain), false),
        ]
    }

    private func paired(_ email: String) -> PairingView { .paired(email: email, deviceName: nil, expired: false, notice: nil) }

    func testEveryPairingScreenIsAsOneOpenedThatWayAtTheDefaultTextSize() {
        for size in Self.upright {
            for (name, state, returned) in pairings { assertItTurns(size, name) { pair(state, returned: returned) } }
        }
        let notices: [PairingMachine.Notice] = [.noServer, .tooMany, .unreachable, .unexpected, .denied, .codeExpired, .revokedOnSite]
        for notice in notices { assertItTurns(Self.windows[0], "\(notice)") { pair(.unpaired(notice: notice)) } }
    }

    func testEveryPairingScreenIsAsOneOpenedThatWayAtLargerTextSizes() {
        for size in Self.upright {
            for text in size == Self.upright[0] ? [UIContentSizeCategory.extraExtraExtraLarge, largest] : [largest] {
                category = text
                for (name, state, returned) in pairings { assertItTurns(size, name) { pair(state, returned: returned) } }
            }
        }
    }

    func testTheSwitchingScreenIsAsOneOpenedThatWay() {
        for size in Self.upright {
            for text in [UIContentSizeCategory.large, .extraExtraExtraLarge, largest] {
                category = text
                for rider in [true, false] { assertItTurns(size, "switching, rider \(rider)") { screens.switching(rider: rider) } }
            }
        }
    }

    /// As beside another app on a tablet: lower, and only narrower.
    func testAWindowOfAnotherHeightOrWidthIsFollowedToo() {
        for text in [UIContentSizeCategory.large, largest] {
            category = text
            for size in [CGSize(width: 768, height: 700), CGSize(width: 507, height: 1024), CGSize(width: 1024, height: 1000)] {
                let expected = opened(size) { pair(code) }
                _ = opened(CGSize(width: 768, height: 1024)) { pair(code) }
                turn(size)
                XCTAssertNil(difference(drawn(root, in: root), expected), "\(Int(size.width))x\(Int(size.height)) \(text.rawValue)")
            }
        }
    }

    /// The same keys, never taken away: a finger that is down on one while the phone turns still presses it, once.
    func testTheKeysTheWordsAndVoiceOversPlaceStay() {
        for text in [UIContentSizeCategory.large, largest] {
            category = text
            for size in Self.windows {
                let spot = "\(Int(size.width))x\(Int(size.height)) \(text.rawValue)"
                _ = opened(size) { pair(code) }
                XCTAssertTrue(pairing.retext(PairingScreenModel.screen(code, now: 539_000, returned: false, instructor: false)))
                layOut()
                let keys = buttons
                let first = pairing.initialFocus
                let pages = scroll?.subviews.compactMap { $0 as? UIStackView } ?? []
                let title = label("Pair this phone")
                focus = title
                turn(turned(size))
                XCTAssertEqual(keys.count, 2, spot)
                XCTAssertTrue(buttons.elementsEqual(keys) { $0 === $1 }, spot)
                XCTAssertTrue(pairing.initialFocus === first, spot)
                XCTAssertEqual(pages.count, 1, spot)
                XCTAssertTrue(pages.first?.superview === scroll, spot)
                XCTAssertTrue(label("Pair this phone") === title, spot)
                XCTAssertTrue(told.isEmpty, "\(spot): VoiceOver is told nothing")
                XCTAssertEqual(label("The code runs out")?.text, "The code runs out in 1:01", spot)
                XCTAssertTrue(pairing.retext(PairingScreenModel.screen(code, now: 540_000, returned: false, instructor: false)))
                XCTAssertEqual(label("The code runs out")?.text, "The code runs out in 1:00", spot)
                keys.forEach { $0.sendActions(for: .primaryActionTriggered) }
                XCTAssertEqual(pressed, [.cancel, .open], spot)
                focus = nil
            }
        }
    }

    /// A page scrolled to its end has no empty space under it when the turned one is lower.
    func testAScrolledPageStaysInsideItsEndsWhenTurned() {
        category = largest
        for size in Self.windows {
            _ = opened(size) { pair(code) }
            guard let page = scroll else { return XCTFail("no scroll") }
            page.contentOffset.y = max(0, page.contentSize.height - page.bounds.height)
            turn(turned(size))
            XCTAssertGreaterThanOrEqual(page.contentOffset.y, 0)
            XCTAssertLessThanOrEqual(page.contentOffset.y, max(0, page.contentSize.height - page.bounds.height) + 0.5, "\(size)")
        }
    }

    /// A size set by hand stays: the page is not touched while the shape is the same.
    func testNothingIsLaidOutAgainWhileTheShapeStays() {
        for text in [UIContentSizeCategory.large, largest] {
            category = text
            _ = opened(Self.windows[0]) { pair(code) }
            let title = label("Pair this phone")
            title?.font = PairingFonts.number(7)
            for _ in 0..<3 {
                root?.setNeedsLayout()
                turn(Self.windows[0])
            }
            XCTAssertTrue(label("Pair this phone") === title)
            XCTAssertEqual(title?.font.pointSize, 7)
            turn(Self.windows[1])
            XCTAssertNotEqual(title?.font.pointSize, 7, "a turn does lay it out, so this measures something")
        }
    }

    func testAPageTurnedWhileTheAppIsAwayStaysHiddenAndIsRightWhenItIsBack() {
        let expected = opened(Self.windows[1]) { pair(code) }
        _ = opened(Self.windows[0]) { pair(code) }
        center.post(name: UIApplication.willResignActiveNotification, object: nil)
        turn(Self.windows[1])
        XCTAssertTrue(pairing.concealed)
        XCTAssertTrue(labels.isEmpty)
        center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        layOut()
        XCTAssertNil(difference(drawn(root, in: root), expected), "back")
    }

    /// For the design review: the pairing screen opened upright and then turned.
    func testTheTurnedPairingScreenIsKeptAsScreenshots() {
        for (text, name) in [(UIContentSizeCategory.large, "ios-pair-code-turned"), (largest, "ios-pair-code-turned-larger-text")] {
            category = text
            _ = opened(CGSize(width: 390, height: 844)) { pair(code) }
            turn(CGSize(width: 844, height: 390))
            guard let shown = root else { return XCTFail("no screen") }
            let shot = XCTAttachment(image: UIGraphicsImageRenderer(bounds: shown.bounds).image { shown.layer.render(in: $0.cgContext) })
            shot.name = name
            shot.lifetime = .keepAlways
            add(shot)
        }
    }
}
