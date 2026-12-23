import Foundation

// A strict JSON reader (RFC 8259) for the backend's answers and the stored classes (issue #1133): the
// Swift twin of Android's Json.kt. The system's reader takes a duplicate key and may round a number,
// and a class's content hash must be the backend's. Values come back as JavaScript's JSON.parse gives
// them: [String: Any], [Any], Double, String, Bool and NSNull. A duplicate key, a lone surrogate, text
// after the value and nesting deeper than `maxDepth` are refused: the server never sends one, and the
// app never guesses what it meant. Pure: Foundation's NSNull only.
enum StrictJson {
    static let maxDepth = 64

    /// The value, or nil for anything that is not JSON in UTF-8. Never throws.
    static func parse(_ bytes: [UInt8]) -> Any? {
        var reader = JsonReader(bytes)
        return try? reader.whole()
    }
}

private struct NotJson: Error {}

private struct JsonReader {
    private let s: [UInt8]
    private var i = 0

    init(_ bytes: [UInt8]) { s = bytes }

    private static let quote = UInt8(ascii: "\"")
    private static let backslash = UInt8(ascii: "\\")
    private static let comma = UInt8(ascii: ",")

    private var next: UInt8? { i < s.count ? s[i] : nil }

    mutating func whole() throws -> Any {
        let out = try value(0)
        space()
        guard next == nil else { throw NotJson() }
        return out
    }

    private mutating func space() {
        while let c = next, c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d { i += 1 }
    }

    private mutating func expect(_ c: UInt8) throws {
        guard next == c else { throw NotJson() }
        i += 1
    }

    /// The value at the next character that is not a space.
    private mutating func value(_ depth: Int) throws -> Any {
        space()
        guard depth <= StrictJson.maxDepth, let c = next else { throw NotJson() }
        switch Unicode.Scalar(c) {
        case "{": return try object(depth)
        case "[": return try array(depth)
        case "\"": return try string()
        case "t": return try word("true", true)
        case "f": return try word("false", false)
        case "n": return try word("null", NSNull())
        default: return try number()
        }
    }

    private mutating func word(_ text: String, _ value: Any) throws -> Any {
        for c in text.utf8 { try expect(c) }
        return value
    }

    private mutating func object(_ depth: Int) throws -> [String: Any] {
        i += 1
        var out: [String: Any] = [:]
        space()
        if next == UInt8(ascii: "}") { i += 1; return out }
        while true {
            space()
            let key = try string()
            guard out[key] == nil else { throw NotJson() }
            space()
            try expect(UInt8(ascii: ":"))
            out[key] = try value(depth + 1)
            space()
            if next != Self.comma { break }
            i += 1
        }
        try expect(UInt8(ascii: "}"))
        return out
    }

    private mutating func array(_ depth: Int) throws -> [Any] {
        i += 1
        var out: [Any] = []
        space()
        if next == UInt8(ascii: "]") { i += 1; return out }
        while true {
            out.append(try value(depth + 1))
            space()
            if next != Self.comma { break }
            i += 1
        }
        try expect(UInt8(ascii: "]"))
        return out
    }

    private mutating func string() throws -> String {
        try expect(Self.quote)
        var out: [UInt8] = []
        while let c = next, c != Self.quote {
            guard c >= 0x20 else { throw NotJson() }
            i += 1
            if c == Self.backslash { try escape(&out) } else { out.append(c) }
        }
        try expect(Self.quote)
        // Only UTF-8 comes back as the same bytes; anything else would be repaired in silence.
        let text = String(decoding: out, as: UTF8.self)
        guard text.utf8.elementsEqual(out) else { throw NotJson() }
        return text
    }

    private mutating func escape(_ out: inout [UInt8]) throws {
        guard let c = next else { throw NotJson() }
        i += 1
        switch Unicode.Scalar(c) {
        case "\"", "\\", "/": out.append(c)
        case "b": out.append(0x08)
        case "f": out.append(0x0c)
        case "n": out.append(0x0a)
        case "r": out.append(0x0d)
        case "t": out.append(0x09)
        case "u":
            var code = try four()
            // A high surrogate and the low one that must follow it are one character.
            if (0xd800..<0xdc00).contains(code) {
                try expect(Self.backslash)
                try expect(UInt8(ascii: "u"))
                let low = try four()
                guard (0xdc00..<0xe000).contains(low) else { throw NotJson() }
                code = 0x10000 + (code - 0xd800) * 0x400 + (low - 0xdc00)
            }
            guard let scalar = Unicode.Scalar(code) else { throw NotJson() }
            out += Array(String(scalar).utf8)
        default: throw NotJson()
        }
    }

    private mutating func four() throws -> UInt32 {
        var out: UInt32 = 0
        for _ in 0..<4 {
            guard let c = next else { throw NotJson() }
            i += 1
            switch c {
            case 0x30...0x39: out = out * 16 + UInt32(c - 0x30)
            case 0x41...0x46: out = out * 16 + UInt32(c - 0x41 + 10)
            case 0x61...0x66: out = out * 16 + UInt32(c - 0x61 + 10)
            default: throw NotJson()
            }
        }
        return out
    }

    private mutating func number() throws -> Double {
        let start = i
        if next == UInt8(ascii: "-") { i += 1 }
        if next == UInt8(ascii: "0") { i += 1 } else { try digits() }
        if next == UInt8(ascii: ".") {
            i += 1
            try digits()
        }
        if next == UInt8(ascii: "e") || next == UInt8(ascii: "E") {
            i += 1
            if next == UInt8(ascii: "+") || next == UInt8(ascii: "-") { i += 1 }
            try digits()
        }
        guard let v = Double(String(decoding: s[start..<i], as: UTF8.self)), v.isFinite else { throw NotJson() }
        return v
    }

    private mutating func digits() throws {
        let start = i
        while let c = next, c >= 0x30, c <= 0x39 { i += 1 }
        if i == start { throw NotJson() }
    }
}
