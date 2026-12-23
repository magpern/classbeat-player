import XCTest
@testable import App

// How long a large class list takes (issue #1185), printed for whoever reads the CI log and never asserted:
// 200 classes of 45 KB. The number that matters to a person is how long the main thread stands still, since
// the app answers no touch meanwhile. The name is late in the alphabet, as the CI job keeps the log's end.
final class ShownListTimeTests: XCTestCase {
    private typealias F = FakeClasses

    /// A class of about 45 KB with the shape of a real one: many small songs with numbers and words.
    private func large() -> [String: Any] {
        var doc = F.doc("Large", songs: 0)
        var songs: [Any] = []
        while songs.count < 430 {
            let n = Double(songs.count)
            songs.append(["title": "Song number \(songs.count)", "artist": "An artist", "at_ms": n * 8_250.5, "cues": [["watts": 180 + n, "text": "Hold on"]]] as [String: Any])
        }
        doc["songs"] = songs
        return doc
    }

    func testTheTimeForTwoHundredClassesIsPrinted() throws {
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        let rig = try ClassRig(FakeStore(record))
        defer { rig.base.remove() }
        rig.launch()
        _ = rig.list()
        let text = F.text(large())
        for n in 1...200 { try rig.base.plant(rig.base.file(F.id(n)), text) }

        let intents = InstructorIntents(
            pairing: rig.pairing, cache: FileClassCache(folder: rig.base.folder), transport: rig.backend, work: ClassQueue()
        )
        // The classes lie there as an app version from before the row files leaves them: the first list writes those.
        for kind in ["the first list", "the second list"] { ask(intents, kind, text.count) }
        fflush(stdout)
    }

    private func ask(_ intents: InstructorIntents, _ kind: String, _ size: Int) {
        // A tick every few milliseconds: the longest time between two is how long the main thread stood still.
        var last = Date(), longest = 0.0
        let tick: () -> Void = {
            longest = max(longest, Date().timeIntervalSince(last))
            last = Date()
        }
        let timer = Timer.scheduledTimer(withTimeInterval: 0.005, repeats: true) { _ in tick() }
        let done = expectation(description: "the list")
        var list: [String: Any]?
        let started = Date()
        intents.listClasses {
            list = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 600)
        let all = Date().timeIntervalSince(started)
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        timer.invalidate()
        XCTAssertEqual(F.rows(list).count, 200)
        print("class list time, \(kind): 200 classes of \(size) bytes, main thread still for \(Int(longest * 1000)) ms, answered after \(Int(all * 1000)) ms")
    }
}
