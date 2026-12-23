// Instructor mode's class intents (issue #1133, ADR 0011 sections 3 and 4): the list, one class and a
// sync. The Swift twin of Android's InstructorIntents.kt. The page names no path, address or token: each
// intent is one fixed native call, and the device token is added in native code (ClassSync). A class
// reaches the page only from the cache, whose documents were checked against their content hash, and only
// once the cache is claimed for the account id of the pairing held (`ready`); while that id is unknown the
// list is empty, as before a first sync. Every answer still passes the controller's last check
// (AnswerPolicy). Every method runs on the main thread. Pure: no import at all.

/// An intent's answer for the page, or nil for the one refused word.
typealias ClassReply = ([String: Any]?) -> Void

final class InstructorIntents {
    private let pairing: PairingService
    private let cache: ClassCache
    private let sync: ClassSync

    /// The last sync's outcome in the class list's words, "waiting" until one has settled anything
    /// (docs/design/class-list.md, "Classes that could not be read, on the phones"). While one runs the word
    /// is "syncing", whatever this is (`shownStatus`).
    private var status = "waiting"

    /// The pairing `status` came from, by PairingService.holding's number, which says nothing of the
    /// pairing; nil for none. The word belongs to that pairing: a new pairing, of the same account too,
    /// starts at "waiting" with the cache kept, so "expired" of the pairing before never shows for a
    /// valid one, and with no pairing held there is no word at all (`shownStatus`).
    private var statusOf: Int?

    init(pairing: PairingService, cache: ClassCache, transport: BackendTransport) {
        self.pairing = pairing
        self.cache = cache
        sync = ClassSync(
            transport: transport, cache: cache,
            credential: { [weak pairing] in pairing?.credential() },
            refused: { [weak pairing] refusal in pairing?.refused(refusal) },
            checked: { [weak pairing] token, device in pairing?.checked(token, device) }
        )
    }

    private func say(_ word: String) {
        status = word
        statusOf = pairing.holding
    }

    /// Makes the cache the paired account's before anything is read from it: another account's classes,
    /// markers and last sync's word go first. False when no pairing says whose it is, or the one held
    /// does not know its account yet: nothing is served, and the cache is not touched.
    private func ready() throws -> Bool {
        if pairing.holding != statusOf { say("waiting") }
        guard let account = pairing.holder?.accountId else { return false }
        if try cache.claim(account) { say("waiting") }
        return true
    }

    /// `{classes: [{id, title, minutes, songs, source?, notUpdated?, needsNewer?}], status, incomplete?}`.
    /// The optional keys are present only when they say something, and carry no id, title or count:
    /// `notUpdated` on a row whose newer version could not be loaded (an older copy is shown), `needsNewer` on
    /// one of a format this app does not know, `incomplete` when a class has no row
    /// (docs/design/class-list.md, "A list that is incomplete").
    ///
    /// Every class file and every marker is either a row or the reason for `incomplete`, whatever it is that
    /// kept it from being a row (issue #1197): no reason is named here, so none can be forgotten. Only when
    /// there are files and none of them could be read is the whole list "unavailable" (issue #1179).
    func listClasses(_ reply: ClassReply) {
        var rows: [ClassRows.Row] = []
        var known: Set<String> = []
        var skipped: Set<String> = []
        var files = 0, unread = 0
        do {
            if try ready() {
                try cache.eachSaved { id, saved in
                    known.insert(id)
                    files += 1
                    switch saved {
                    case let .whole(text): if let row = ClassRows.row(id, StrictJson.parse(text)) { rows.append(row) }
                    case .damaged: break
                    case .unread: unread += 1
                    }
                }
                skipped = try cache.skipped()
            }
        } catch {
            return Self.unavailable(reply)
        }
        if files > 0, unread == files { return Self.unavailable(reply) }
        let list = ClassRows.ordered(rows).map { Self.shown($0, older: skipped.contains($0.id)) }
        var answer: [String: Any] = ["classes": list, "status": shownStatus]
        if !known.union(skipped).isSubset(of: rows.map { $0.id }) { answer["incomplete"] = true }
        reply(answer)
    }

    /// What this read found, never kept: the next one that works shows the list again.
    private static func unavailable(_ reply: ClassReply) { reply(["classes": [Any](), "status": "unavailable"]) }

    private static func shown(_ row: ClassRows.Row, older: Bool) -> [String: Any] {
        var out: [String: Any] = ["id": row.id, "title": row.title, "minutes": row.minutes, "songs": row.songs]
        if let source = row.source { out["source"] = source }
        if older { out["notUpdated"] = true }
        if row.newer { out["needsNewer"] = true }
        return out
    }

    /// Syncs now, then answers as `listClasses`. A running sync of the same pairing is joined, not doubled.
    func syncNow(_ reply: @escaping ClassReply) {
        sync.run { [weak self] outcome in
            guard let self = self else { return reply(nil) }
            self.say(Self.word(outcome))
            self.listClasses(reply)
        }
    }

    /// `{document}` for a cached class, or `{error: "not_found"}`.
    func getClass(_ id: String, _ reply: ClassReply) {
        guard Calls.isClassId(id) else { return reply(nil) }
        let mine = (try? ready()) ?? false
        guard mine, let text = try? cache.document(id), let document = StrictJson.parse(text) else { return reply(["error": "not_found"]) }
        reply(["document": document])
    }

    /// Unpairs this phone: the token and the cache go, and instructor mode closes (PairingService.forgotten).
    func unpair() {
        pairing.unpair()
        say("waiting")
    }

    /// The screen that made this is gone: its sync and its pairing stop, and neither reads, stores or
    /// deletes anything more. The screen made next starts from what is stored.
    func close() {
        pairing.close()
        sync.stop()
    }

    private var shownStatus: String {
        // Whatever the last sync said, it said it of a pairing that is gone.
        if pairing.holding == nil { return "unpaired" }
        if case .paired(_, _, true, _) = pairing.view() { return "expired" }
        return sync.busy ? "syncing" : status
    }

    private static func word(_ outcome: ClassSync.Outcome) -> String {
        switch outcome {
        case .upToDate: return "synced"
        case .offline: return "offline"
        case .expired, .notPaired: return "expired"
        case .gone: return "unpaired"
        case .retry, .unexpected, .storage: return "waiting"
        // Nothing settled: whose classes they are was not said, or the sync was of a pairing no longer held,
        // which says nothing of the one that is.
        case .superseded, .accountUnknown: return "waiting"
        }
    }
}
