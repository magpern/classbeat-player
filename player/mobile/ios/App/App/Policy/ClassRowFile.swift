import Foundation

// What the class list shows of one class, kept beside its file so that a list need not parse the whole class
// (issue #1215): the Swift twin of Android's ClassRowFile.kt. Only FileClassCache reads and writes it.
//
// Five lines: the version, the class file's size, its content hash, the row as canonical JSON (null for a
// class that has none), and a hash of the four before it. It counts only for the very bytes it was made of and
// only when every byte of it is as written; any other is as good as none, and the class is read in full.
// Pure: Foundation's NSNull only.
struct ClassRowFile {
    /// To be raised whenever ClassRows makes another row of the same class, or a row holds something else, and
    /// whenever what counts as an acceptable or canonical class changes (StrictJson, CanonicalJson): a row also
    /// says that its class passed the full check, which is not made again while the row counts.
    private static let version = "1"

    /// The class's row, or nil for a class that has none.
    let row: ClassRows.Row?

    static func text(_ hash: String, _ size: Int, _ row: ClassRows.Row?) -> [UInt8]? {
        var shown: Any = NSNull()
        if let row = row {
            let source: Any = row.source ?? NSNull()
            shown = ["title": row.title, "minutes": Double(row.minutes), "songs": Double(row.songs), "source": source, "newer": row.newer] as [String: Any]
        }
        guard let line = try? CanonicalJson.write(shown) else { return nil }
        var lines = Array("\(version)\n\(size)\n\(hash)\n".utf8)
        lines += line
        lines.append(newline)
        return lines + Array(CanonicalJson.hash(lines).utf8)
    }

    /// Nil when `bytes` do not count for the class `id` whose file has this `hash` and `size`.
    init?(_ bytes: [UInt8], _ id: String, _ hash: String, _ size: Int) {
        let lines = bytes.split(separator: Self.newline, omittingEmptySubsequences: false).map { Array($0) }
        guard lines.count == 5, lines[0] == Array(Self.version.utf8), lines[1] == Array(String(size).utf8), lines[2] == Array(hash.utf8),
              lines[4] == Array(CanonicalJson.hash(Array(bytes.dropLast(lines[4].count))).utf8),
              let shown = StrictJson.parse(lines[3]) else { return nil }
        if shown is NSNull {
            row = nil
            return
        }
        guard let d = shown as? [String: Any], let title = d["title"] as? String, let newer = d["newer"] as? Bool,
              let minutes = Self.wholeNumber(d["minutes"]), let songs = Self.wholeNumber(d["songs"]) else { return nil }
        row = ClassRows.Row(id: id, title: title, minutes: minutes, songs: songs, source: d["source"] as? String, newer: newer)
    }

    private static let newline = UInt8(ascii: "\n")

    private static func wholeNumber(_ v: Any?) -> Int? { (v as? Double).flatMap { Int(exactly: $0) } }
}
