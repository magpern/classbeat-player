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

    /// The last sync's outcome in the class list's words (docs/design/class-list.md, "Status").
    private var status = "syncing"

    /// The pairing `status` came from, by PairingService.holding's number, which says nothing of the
    /// pairing; nil for none. The word belongs to that pairing: a new pairing, of the same account too,
    /// starts at "syncing" with the cache kept, so "expired" of the pairing before never shows for a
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
        if pairing.holding != statusOf { say("syncing") }
        guard let account = pairing.holder?.accountId else { return false }
        if try cache.claim(account) { say("syncing") }
        return true
    }

    /// `{classes: [{id, title, minutes, songs, source?, notUpdated?}], status, incomplete?}`: every
    /// cached class with the list's shape. The optional keys are present only when they say something,
    /// and carry no id, title or count: `notUpdated` on a row whose newer version could not be loaded (an
    /// older copy is shown), `incomplete` when such a class, or one whose saved file is damaged, has no row
    /// (docs/design/class-list.md, "A list that is incomplete").
    func listClasses(_ reply: ClassReply) {
        var rows: [ClassRows.Row] = []
        var skipped: Set<String> = []
        var missing: Set<String> = []
        do {
            if try ready() {
                for (id, hash) in try cache.held() {
                    if hash == nil { missing.insert(id) }
                    if let text = try cache.document(id), let row = ClassRows.row(id, StrictJson.parse(text)) { rows.append(row) }
                }
                skipped = try cache.skipped()
            }
        } catch {
            return reply(["classes": [Any](), "status": "unavailable"])
        }
        let status = shownStatus
        // No cue beside the "could not be read" plate. Unpaired, there is no marker to show one for.
        if status == "unavailable" { (skipped, missing) = ([], []) }
        let list = ClassRows.ordered(rows).map { Self.shown($0, older: skipped.contains($0.id)) }
        var answer: [String: Any] = ["classes": list, "status": status]
        if !skipped.union(missing).isSubset(of: rows.map { $0.id }) { answer["incomplete"] = true }
        reply(answer)
    }

    private static func shown(_ row: ClassRows.Row, older: Bool) -> [String: Any] {
        var out: [String: Any] = ["id": row.id, "title": row.title, "minutes": row.minutes, "songs": row.songs]
        if let source = row.source { out["source"] = source }
        if older { out["notUpdated"] = true }
        return out
    }

    /// Syncs now, then answers as `listClasses`. A running sync of the same pairing is joined, not doubled.
    func syncNow(_ reply: @escaping ClassReply) {
        sync.run { [weak self] outcome in
            guard let self = self else { return reply(nil) }
            // A sync let go for a newer pairing says nothing about the pairing held: the list shows that
            // pairing's own state, "syncing" until its own sync settles.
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
        say("syncing")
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
        return status
    }

    private static func word(_ outcome: ClassSync.Outcome) -> String {
        switch outcome {
        case .upToDate: return "synced"
        case .offline: return "offline"
        case .retry, .unexpected: return "waiting"
        case .expired, .notPaired: return "expired"
        case .gone: return "unpaired"
        case .storage: return "unavailable"
        // Whose classes they are is asked again at the next sync; until then the list is as before a first sync.
        case .superseded, .accountUnknown: return "syncing"
        }
    }
}
