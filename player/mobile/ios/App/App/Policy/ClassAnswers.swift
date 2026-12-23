import Foundation

// What the player API answers to the list and the class calls (issue #1133; schema/player-api/v1, ADR
// 0002 sections 6 and 7), read strictly: the Swift twin of Android's ClassAnswers.kt. Anything not
// exactly an expected answer is "unexpected": the app never guesses, and never deletes on it. Pure:
// Foundation's JSON types only.
enum ClassAnswers {
    /// A class the account holds now, or a removal marker. No content.
    struct Change: Equatable {
        let id: String
        let removed: Bool
        let hash: String?
        let position: Int
    }

    /// Why an answer is not a result. Only `gone` ever leads to deleting anything.
    enum Why: Equatable { case offline, retry, gone, expired, unexpected }

    enum Listed: Equatable {
        case page(changes: [Change], cursor: Int, more: Bool)
        case resync
        case refused(Why)
    }

    enum Fetched: Equatable {
        /// The document with its hash checked, as canonical JSON.
        case document(hash: String, text: [UInt8])
        case notFound
        /// Not a class to keep: that class is skipped, and its cached copy kept.
        case unusable
        /// An answer that cannot be read and may be about this one class: a server fault, or a body that is
        /// not a JSON object. The class is asked for again at the next sync, and the others go on (issue #1197).
        case unreadable(Why)
        /// An answer about the pairing, the connection or the rate: nothing more is asked for now.
        case refused(Why)
    }

    /// Statuses that say nothing of the class asked for: the token's, and the rate limit.
    private static let notTheClass = [401, 403, 429]
    static let pageMax = 500
    private static let maxSource = 10_000
    private static let maxSafe = 9_007_199_254_740_991.0
    private static let hashForm = "sha256:[0-9a-f]{64}"
    private static let day = "[0-9]{4}-[0-9]{2}-[0-9]{2}"
    private static let stamp = day + "T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})"
    private static let changeKeys: Set<String> = [
        "class_id", "source", "source_class_id", "publication_number", "removed", "content_hash", "published_at", "position",
    ]
    private static let classKeys: Set<String> = [
        "class_id", "source", "source_class_id", "publication_number", "content_hash", "position", "document",
    ]

    private static func only(_ v: Any?, _ keys: Set<String>) -> [String: Any]? {
        guard let object = v as? [String: Any], Set(object.keys) == keys else { return nil }
        return object
    }

    private static func isTruth(_ v: Any?) -> Bool? {
        guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.doubleValue != 0
    }

    /// A JSON integer held exactly; one larger than 2^53 is refused, never rounded.
    private static func whole(_ v: Any?, _ least: Int) -> Int? {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        guard d == d.rounded(.down), d >= Double(least), d <= maxSafe else { return nil }
        return Int(d)
    }

    private static func isText(_ v: Any?, _ most: Int) -> Bool {
        guard let s = v as? String else { return false }
        return !s.isEmpty && s.utf16.count <= most
    }

    private static func contentHash(_ v: Any?) -> String? {
        guard let s = v as? String, WholeMatch.matches(s, hashForm) else { return nil }
        return s
    }

    static func why(_ a: HttpAnswer) -> Why {
        guard case let .http(status, _, _) = a else { return .offline }
        if status == 429 || status >= 500 { return .retry }
        switch PairingProtocol.tokenRefusal(a) {
        case .gone: return .gone
        case .expired: return .expired
        case nil: return .unexpected
        }
    }

    private static func change(_ v: Any) -> Change? {
        guard let o = only(v, changeKeys),
              let id = o["class_id"] as? String, Calls.isClassId(id),
              let removed = isTruth(o["removed"]),
              let position = whole(o["position"], 1), whole(o["publication_number"], 1) != nil,
              isText(o["source"], maxSource), isText(o["source_class_id"], 100),
              let published = o["published_at"] as? String, WholeMatch.matches(published, stamp) else { return nil }
        // A removal has no hash; a class always has one.
        let hash = contentHash(o["content_hash"])
        guard removed ? o["content_hash"] is NSNull : hash != nil else { return nil }
        return Change(id: id, removed: removed, hash: hash, position: position)
    }

    /// `GET /api/player/changes?after=...`: one page in sync order. Places only grow, lie above `after`
    /// and at or below the page's cursor, a class is listed once, and a page with more to follow moves
    /// the cursor.
    static func parseChanges(_ a: HttpAnswer, after: Int) -> Listed {
        guard case let .http(status, body, _) = a else { return .refused(.offline) }
        if status == 409, let o = only(body, ["error", "cursor"]),
           o["error"] as? String == "resync_required", whole(o["cursor"], 0) != nil { return .resync }
        if status != 200 { return .refused(why(a)) }
        guard let o = only(body, ["changes", "cursor", "more"]), let list = o["changes"] as? [Any],
              let cursor = whole(o["cursor"], after), let more = isTruth(o["more"]),
              list.count <= pageMax, !(more && cursor == after) else { return .refused(.unexpected) }
        var changes: [Change] = []
        var ids: Set<String> = []
        var last = after
        for raw in list {
            guard let c = change(raw), c.position > last, c.position <= cursor, !ids.contains(c.id) else {
                return .refused(.unexpected)
            }
            ids.insert(c.id)
            changes.append(c)
            last = c.position
        }
        return .page(changes: changes, cursor: cursor, more: more)
    }

    /// `GET /api/player/classes/{id}`: kept only when the document's own content hash (ADR 0003) is the
    /// one the answer states. Checked here, in native code, so the web view never gets a class whose
    /// hash was not checked. An answer over the transport's limit is a class that could not be
    /// loaded, and the ones after it still are. One with no body, or a body that is not a JSON object, says
    /// nothing of the class: it is asked for again the next time, after the others.
    static func parseClass(_ a: HttpAnswer, _ id: String) -> Fetched {
        guard case let .http(status, body, _) = a else { return .refused(.offline) }
        if status == 404, only(body, ["error"])?["error"] as? String == "not_found" { return .notFound }
        if notTheClass.contains(status) { return .refused(why(a)) }
        if status != 200 { return .unreadable(why(a)) }
        if body is TooLong { return .unusable }
        guard body is [String: Any] else { return .unreadable(.unexpected) }
        guard let o = only(body, classKeys), o["class_id"] as? String == id,
              let hash = contentHash(o["content_hash"]), let document = o["document"] as? [String: Any],
              whole(o["position"], 1) != nil, whole(o["publication_number"], 1) != nil,
              isText(o["source"], maxSource), isText(o["source_class_id"], 100),
              let text = try? CanonicalJson.write(document), CanonicalJson.hash(text) == hash else { return .unusable }
        return .document(hash: hash, text: text)
    }
}
