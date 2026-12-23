import Foundation

// The instructor's class list rows (issue #1133): the Swift twin of Android's ClassRows.kt. One per
// cached class whose document has the shape, sorted by title A to Z without regard to case or accents,
// equal titles by id; never by time, use or popularity (plan rules 11 and 13). Pure: Foundation's JSON
// types and text comparison only.
enum ClassRows {
    struct Row: Equatable {
        let id: String
        let title: String
        let minutes: Int
        let songs: Int
        /// The one music source the page marks, by its name; nil for every other (MarkedSource).
        let source: String?
    }

    private static let sports: Set<String> = ["cycling", "running"]
    private static let msPerMinute = 60_000.0
    private static let english = Locale(identifier: "en")

    /// The displayed fields of a document, or nil when it has not the shape. The sources' names are the
    /// class format's (schema/), not this file's, so any name is enough.
    static func row(_ id: String, _ document: Any?) -> Row? {
        guard let d = document as? [String: Any], let about = d["class"] as? [String: Any],
              let music = d["music"] as? [String: Any], let songs = d["songs"] as? [Any],
              let title = about["title"] as? String, let sport = about["sport"] as? String, sports.contains(sport),
              let source = music["source"] as? String, !source.isEmpty,
              let lasts = about["length_ms"] as? NSNumber, CFGetTypeID(lasts) != CFBooleanGetTypeID() else { return nil }
        let ms = lasts.doubleValue
        guard ms.isFinite, ms >= 0, ms < 1e12 else { return nil }
        let minutes = Int((ms / msPerMinute).rounded())
        return Row(id: id, title: title, minutes: minutes, songs: songs.count, source: source == MarkedSource.name ? source : nil)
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
