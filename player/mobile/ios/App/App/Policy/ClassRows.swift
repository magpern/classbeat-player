import Foundation

// The instructor's class list rows (issue #1133): the Swift twin of Android's ClassRows.kt. One per
// cached class whose document has the shape, sorted by title A to Z without regard to case or accents,
// equal titles by id; never by time, use or popularity (plan rules 11 and 13). The rows are kept
// beside the classes: a change to what `row` makes of a class raises ClassRowFile's version. Pure: Foundation's
// JSON types and text comparison only.
enum ClassRows {
    struct Row: Equatable {
        let id: String
        let title: String
        let minutes: Int
        let songs: Int
        /// Where the class's songs come from, as its document says it. The page knows the names, and says of a
        /// class with another one that it needs a newer player (modes/classes.ts).
        let source: String?
        /// Of a format this app does not know, so the row says that it needs a newer player; its source is not read.
        var newer = false
    }

    private static let sports: Set<String> = ["cycling", "running"]
    private static let msPerMinute = 60_000.0
    private static let untitled = "Untitled class"
    /// Past any length a class can have (a day): the page refuses a whole list with a number it cannot hold.
    private static let maxMs = 1e12
    private static let english = Locale(identifier: "en")

    /// The displayed fields of a document, or nil when it has not the shape: then the list has the
    /// incomplete cue for it (InstructorIntents.listClasses).
    static func row(_ id: String, _ document: Any?) -> Row? {
        guard let d = document as? [String: Any] else { return nil }
        return newerMajor(id, d) ?? known(id, d)
    }

    private static func wholeMinutes(_ v: Any?) -> Int? {
        guard let lasts = v as? NSNumber, CFGetTypeID(lasts) != CFBooleanGetTypeID() else { return nil }
        let ms = lasts.doubleValue
        guard ms.isFinite, ms >= 0, ms < maxMs else { return nil }
        return Int((ms / msPerMinute).rounded())
    }

    /// A document of a format major this app does not know (ADR 0003 section 7), as the desktop lists it:
    /// its shape is not read, and only a title and a length that are plainly there are kept.
    private static func newerMajor(_ id: String, _ d: [String: Any]) -> Row? {
        guard let version = d["format_version"] as? String, WholeMatch.matches(version, "[0-9]+\\.[0-9]+"),
              !WholeMatch.matches(version, "0*1\\.[0-9]+") else { return nil }
        let about = d["class"] as? [String: Any] ?? [:]
        let title = about["title"] as? String ?? ""
        return Row(id: id, title: title.isEmpty ? untitled : title, minutes: wholeMinutes(about["length_ms"]) ?? 0, songs: 0, source: nil, newer: true)
    }

    /// The sources' names are the class format's (schema/), not this file's: any name is given to the page.
    private static func known(_ id: String, _ d: [String: Any]) -> Row? {
        guard let about = d["class"] as? [String: Any],
              let music = d["music"] as? [String: Any], let songs = d["songs"] as? [Any],
              let title = about["title"] as? String, !title.isEmpty, let sport = about["sport"] as? String, sports.contains(sport),
              let source = music["source"] as? String, !source.isEmpty,
              let minutes = wholeMinutes(about["length_ms"]) else { return nil }
        return Row(id: id, title: title, minutes: minutes, songs: songs.count, source: source)
    }

    static func ordered(_ rows: [Row]) -> [Row] {
        rows.sorted { a, b in
            switch a.title.compare(b.title, options: [.caseInsensitive, .diacriticInsensitive], range: nil, locale: english) {
            case .orderedAscending: return true
            case .orderedDescending: return false
            default: return a.id < b.id
            }
        }
    }
}
