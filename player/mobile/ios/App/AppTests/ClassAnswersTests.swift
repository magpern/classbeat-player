import XCTest
@testable import App

// The player API's answers about classes read strictly (issue #1133), as Android's ClassAnswersTest.
final class ClassAnswersTests: XCTestCase {
    private typealias F = FakeClasses
    private let unexpected = ClassAnswers.Listed.refused(.unexpected)

    private func with(_ answer: HttpAnswer, _ key: String, _ value: Any?) -> HttpAnswer {
        guard case let .http(status, body, _) = answer, var o = body as? [String: Any] else { return .unreachable }
        o[key] = value
        return .http(status: status, body: o, retryAfterS: nil)
    }

    func testAPageIsReadInOrderWithRemovalsCarryingNoHash() {
        let a = F.doc("A")
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(9, true, F.change(F.id(1), 3, a), F.change(F.id(2), 5)), after: 2), .page(
            changes: [
                ClassAnswers.Change(id: F.id(1), removed: false, hash: F.hash(a), position: 3),
                ClassAnswers.Change(id: F.id(2), removed: true, hash: nil, position: 5),
            ],
            cursor: 9, more: true
        ))
    }

    func testAPageThatGoesBackRepeatsOvershootsOrStallsIsUnexpected() {
        let a = F.doc("A")
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(9, false, F.change(F.id(1), 2, a)), after: 2), unexpected)
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(9, false, F.change(F.id(1), 3, a), F.change(F.id(1), 4, a)), after: 0), unexpected)
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(3, false, F.change(F.id(1), 4, a)), after: 0), unexpected)
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(2, true), after: 2), unexpected)
        XCTAssertEqual(ClassAnswers.parseChanges(F.page(1, false), after: 2), unexpected)
        XCTAssertEqual(ClassAnswers.parseChanges(with(F.page(9, false), "x", 1), after: 0), unexpected)
        for body in [nil, TooLong()] as [Any?] { XCTAssertEqual(ClassAnswers.parseChanges(FakeBackend.answered(body), after: 0), unexpected) }
    }

    func testAChangeThatIsNotExactlyOneMakesThePageUnexpected() {
        let good = F.change(F.id(1), 3, F.doc("A"))
        let bad: [(String, Any?)] = [
            ("class_id", "../device"), ("class_id", 7), ("removed", 0), ("removed", true), ("content_hash", NSNull()),
            ("content_hash", "sha256:" + String(repeating: "A", count: 64)), ("position", 0), ("position", 3.5), ("position", true),
            ("position", 9_007_199_254_740_992.0), ("publication_number", 0), ("source", ""), ("source_class_id", String(repeating: "x", count: 101)),
            ("published_at", "yesterday"), ("later", 1), ("source", nil),
        ]
        for (key, value) in bad {
            var c = good
            c[key] = value
            XCTAssertEqual(ClassAnswers.parseChanges(F.page(9, false, c), after: 0), unexpected, "\(key) \(String(describing: value))")
        }
    }

    func testTheRefusalsAreReadFromTheStatusAndTheCode() {
        let rows: [(HttpAnswer, ClassAnswers.Listed)] = [
            (.unreachable, .refused(.offline)),
            (.http(status: 429, body: nil, retryAfterS: 3), .refused(.retry)),
            (FakeBackend.error(500, "x"), .refused(.retry)),
            (FakeBackend.error(401, "token_unknown"), .refused(.gone)),
            (FakeBackend.error(401, "token_revoked"), .refused(.gone)),
            (FakeBackend.tokenExpired, .refused(.expired)),
            (FakeBackend.error(401, "other"), unexpected),
            (FakeBackend.error(404, "not_found"), unexpected),
            (F.resync, .resync),
            (FakeBackend.error(409, "resync_required"), unexpected),
        ]
        for (answer, want) in rows { XCTAssertEqual(ClassAnswers.parseChanges(answer, after: 7), want, "\(answer)") }
    }

    func testAClassIsKeptOnlyWithItsOwnContentHashAsCanonicalText() {
        let d = F.doc("A"), id = F.id(1)
        XCTAssertEqual(ClassAnswers.parseClass(F.answer(id, d), id), .document(hash: F.hash(d), text: F.text(d)))
        XCTAssertEqual(ClassAnswers.parseClass(F.answer(id, d, hash: F.hash(F.doc("B"))), id), .unusable)
        XCTAssertEqual(ClassAnswers.parseClass(F.answer(F.id(2), d), id), .unusable)
        XCTAssertEqual(ClassAnswers.parseClass(with(F.answer(id, d), "later", 1), id), .unusable)
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.answered(TooLong()), id), .unusable)
        // Empty or not JSON, and JSON that is no object: the class is not decided about.
        for body in [nil, NSNull(), [1], "text"] as [Any?] {
            XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.answered(body), id), .unreadable(.unexpected), "\(String(describing: body))")
        }
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(404, "not_found"), id), .notFound)
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(404, "other"), id), .unreadable(.unexpected))
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(503, "x"), id), .unreadable(.retry))
        // The token, the rate and the connection are not this class's: nothing more is asked for.
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(429, "x"), id), .refused(.retry))
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(403, "x"), id), .refused(.unexpected))
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.tokenExpired, id), .refused(.expired))
        XCTAssertEqual(ClassAnswers.parseClass(FakeBackend.error(401, "token_revoked"), id), .refused(.gone))
        XCTAssertEqual(ClassAnswers.parseClass(.unreachable, id), .refused(.offline))
    }
}
