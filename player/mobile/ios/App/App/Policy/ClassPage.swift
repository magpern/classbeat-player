// One page of the class sync being applied (issue #1133; split out of ClassSync.swift in issue #1185): what
// goes, what is fetched and what is asked for again. It touches no file and makes no call. Pure: no import
// at all.
struct ClassPage {
    /// Where it was asked from: with that cursor stored it comes again.
    let from: Int
    /// Where it leads.
    let cursor: Int
    let more: Bool
    /// What was held when it came, less what it removed or fetched.
    var held: [String: String?]
    /// Non-nil during a resync: every class id the full walk has listed so far.
    var seen: Set<String>?

    /// Goes through `changes` in order, up to the first class that is to be fetched: gives the ids to remove
    /// before that, and that class with the changes after it, or nil when none is left.
    mutating func next(_ changes: [ClassAnswers.Change], _ skipped: inout Set<String>) -> (removed: [String], fetch: (id: String, rest: [ClassAnswers.Change])?) {
        var removed: [String] = []
        for (i, c) in changes.enumerated() {
            if c.removed {
                seen?.remove(c.id)
                removed.append(c.id)
                skipped.remove(c.id)
                held[c.id] = nil
                continue
            }
            seen?.insert(c.id)
            // Held and verified at this hash: any earlier rejection of this class is over.
            if held[c.id] == c.hash {
                skipped.remove(c.id)
                continue
            }
            held[c.id] = nil
            return (removed: removed, fetch: (id: c.id, rest: Array(changes.dropFirst(i + 1))))
        }
        return (removed: removed, fetch: nil)
    }

    /// The classes held that a completed resync did not list. One it fetched was listed, so what was held
    /// when its last page came is all there is to ask.
    var unlisted: [String] {
        guard let seen = seen, !more else { return [] }
        return held.keys.filter { !seen.contains($0) }
    }

    /// The classes whose file is damaged and that the page said nothing new of.
    var damaged: [String] {
        held.filter { $0.value == nil && seen?.contains($0.key) != false }.map { $0.key }
    }
}
