import Foundation

// RFC 8785 canonical JSON, the bytes a class's content hash is taken over (issue #1133, ADR 0003: the
// backend's `sha256:` and the hex of SHA-256 of the canonical document): the Swift twin of Android's
// CanonicalJson.kt. It takes the values StrictJson gives. Keys are sorted by UTF-16 code units, strings
// escape only what RFC 8785 says, and numbers are written as ECMAScript writes them. Pure:
// Foundation's JSON types only.
enum CanonicalJson {
    struct Unsupported: Error {}

    static func write(_ value: Any) throws -> [UInt8] {
        var out: [UInt8] = []
        try write(value, &out)
        return out
    }

    /// `sha256:` and 64 lower-case hex digits over the canonical bytes, as the backend sends `content_hash`.
    static func hash(_ canonical: [UInt8]) -> String { "sha256:" + Sha256.hex(canonical) }

    private static func write(_ value: Any, _ out: inout [UInt8]) throws {
        if let text = value as? String {
            string(text, &out)
        } else if value is NSNull {
            out += Array("null".utf8)
        } else if let object = value as? [String: Any] {
            out.append(UInt8(ascii: "{"))
            let keys = object.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
            for (i, key) in keys.enumerated() {
                if i > 0 { out.append(UInt8(ascii: ",")) }
                string(key, &out)
                out.append(UInt8(ascii: ":"))
                try write(object[key] ?? NSNull(), &out)
            }
            out.append(UInt8(ascii: "}"))
        } else if let list = value as? [Any] {
            out.append(UInt8(ascii: "["))
            for (i, item) in list.enumerated() {
                if i > 0 { out.append(UInt8(ascii: ",")) }
                try write(item, &out)
            }
            out.append(UInt8(ascii: "]"))
        } else if let n = value as? NSNumber {
            // A JSON true or false is told from a number by its type: both are NSNumber here.
            let isTruth = CFGetTypeID(n) == CFBooleanGetTypeID()
            let text = isTruth ? (n.doubleValue == 0 ? "false" : "true") : try number(n.doubleValue)
            out += Array(text.utf8)
        } else {
            throw Unsupported()
        }
    }

    /// The bytes with a short escape, and the letter of each.
    private static let short: [UInt8: String] = [
        0x22: "\"", 0x5c: "\\", 0x08: "b", 0x09: "t", 0x0a: "n", 0x0c: "f", 0x0d: "r",
    ]
    private static let hex = Array("0123456789abcdef".utf8)

    private static func string(_ text: String, _ out: inout [UInt8]) {
        out.append(UInt8(ascii: "\""))
        for c in text.utf8 {
            if c >= 0x20, c != 0x22, c != 0x5c {
                out.append(c)
            } else if let letter = short[c] {
                out.append(UInt8(ascii: "\\"))
                out += Array(letter.utf8)
            } else {
                out += Array("\\u00".utf8) + [hex[Int(c >> 4)], hex[Int(c & 15)]]
            }
        }
        out.append(UInt8(ascii: "\""))
    }

    /// ECMAScript's Number::toString: the shortest digits that read back, placed as JavaScript places
    /// them. Swift's own description has those digits; only their placing differs.
    static func number(_ x: Double) throws -> String {
        guard x.isFinite else { throw Unsupported() }
        if x == 0 { return "0" }
        let sign = x < 0 ? "-" : ""
        // "123.45", "1e-07" or "1.5e+300": the digits, and where the point goes among them.
        let parts = "\(x < 0 ? -x : x)".split(separator: "e")
        let plain = parts[0].split(separator: ".")
        var digits = String(plain[0]) + (plain.count > 1 ? String(plain[1]) : "")
        var point = plain[0].count + (parts.count > 1 ? Int(parts[1]) ?? 0 : 0)
        while digits.hasPrefix("0") {
            digits.removeFirst()
            point -= 1
        }
        while digits.hasSuffix("0") { digits.removeLast() }
        let size = digits.count
        if size <= point, point <= 21 { return sign + digits + String(repeating: "0", count: point - size) }
        if point > 0, point <= 21 { return sign + digits.dropLast(size - point) + "." + digits.dropFirst(point) }
        if point > -6, point <= 0 { return sign + "0." + String(repeating: "0", count: -point) + digits }
        let mantissa = size == 1 ? digits : digits.dropLast(size - 1) + "." + digits.dropFirst(1)
        let power = point - 1
        return sign + mantissa + "e" + (power < 0 ? "-" : "+") + String(power < 0 ? -power : power)
    }
}
