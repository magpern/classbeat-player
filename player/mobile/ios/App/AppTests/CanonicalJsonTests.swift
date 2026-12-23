import XCTest
@testable import App

// The strict JSON reader, the canonical text and its hash (issue #1133), as Android's JsonTest and
// CanonicalJsonTest: the backend's own hash of every schema example comes out the same.
final class CanonicalJsonTests: XCTestCase {
    /// An e with an acute accent, one code point.
    private let accented = "\u{e9}"

    private func parse(_ text: String) -> Any? { StrictJson.parse(Array(text.utf8)) }

    private func canonical(_ text: String) -> String? {
        parse(text).flatMap { try? CanonicalJson.write($0) }.map { String(decoding: $0, as: UTF8.self) }
    }

    func testMatchesTheBackendsHashOfEveryExampleDocument() throws {
        XCTAssertGreaterThan(ClassExamples.documents.count, 1)
        for (name, hash, text) in ClassExamples.documents {
            var document = try XCTUnwrap(parse(text) as? [String: Any], name)
            XCTAssertEqual(CanonicalJson.hash(try CanonicalJson.write(document)), hash, name)
            document["format_version"] = "1.1"
            XCTAssertNotEqual(CanonicalJson.hash(try CanonicalJson.write(document)), hash, name)
        }
    }

    /// The published test values (FIPS 180-4), and the lengths around a block's end.
    func testTheHashIsSha256() {
        let rows: [([UInt8], String)] = [
            ([], "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"),
            (Array("abc".utf8), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"),
            (
                Array("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq".utf8),
                "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
            ),
            (Array(repeating: 0x61, count: 55), "9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318"),
            (Array(repeating: 0x61, count: 56), "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a"),
            (Array(repeating: 0x61, count: 64), "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb"),
            (Array(repeating: 0x61, count: 1_000_000), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"),
        ]
        for (bytes, hex) in rows { XCTAssertEqual(Sha256.hex(bytes), hex, "\(bytes.count) bytes") }
    }

    func testWritesNumbersAsEcmaScriptDoes() {
        // Expected values from the `canonicalize` package under Node, as on Android.
        let cases: [(Double, String)] = [
            (1e21, "1e+21"), (1e-7, "1e-7"), (123.456, "123.456"), (-0.000001, "-0.000001"), (Double.leastNonzeroMagnitude, "5e-324"),
            (1.7976931348623157e308, "1.7976931348623157e+308"), (0.1 + 0.2, "0.30000000000000004"), (100, "100"),
            (1e20, "100000000000000000000"), (12_345_678_901_234_567_168, "12345678901234567000"), (-1.5e-10, "-1.5e-10"),
            (0.000123, "0.000123"), (0, "0"), (-0.0, "0"), (9_007_199_254_740_992, "9007199254740992"), (1e16, "10000000000000000"),
        ]
        for (x, want) in cases { XCTAssertEqual(try? CanonicalJson.number(x), want) }
        for x in [Double.nan, .infinity, -.infinity] { XCTAssertThrowsError(try CanonicalJson.write(x)) }
    }

    func testSortsKeysAndEscapesAsRfc8785() {
        XCTAssertEqual(
            canonical(#"{"b":"\u0001\u001f\"\\\n\/","a":[true,null,1.5],"\u00e9":1,"Z":{}}"#),
            #"{"Z":{},"a":[true,null,1.5],"b":"\u0001\u001f\"\\\n/",""# + accented + #"":1}"#
        )
        // By code point U+FF61 comes before U+1F600; by UTF-16 unit 0xD83D comes before 0xFF61.
        XCTAssertEqual(canonical(#"{"\uff61":2,"\ud83d\ude00":1}"#), "{\"\u{1F600}\":1,\"\u{FF61}\":2}")
    }

    func testTheReaderReadsEveryKindOfValue() {
        XCTAssertEqual(
            canonical(#" { "a": [1, -2.5e2, true, false, null], "b": "x\"\\\/\b\f\n\r\t\u00e9" } "#),
            #"{"a":[1,-250,true,false,null],"b":"x\"\\/\b\f\n\r\t"# + accented + "\"}"
        )
        // Yes and no stay themselves, and are not one and nought.
        XCTAssertEqual(canonical("[true,1,false,0]"), "[true,1,false,0]")
        XCTAssertEqual((parse(#""\ud83d\ude00""#) as? String).map { Array($0.utf8) }, [0xF0, 0x9F, 0x98, 0x80])
        XCTAssertNotNil(parse(String(repeating: "[", count: 65) + String(repeating: "]", count: 65)))
    }

    /// Also two that Swift reads as the same text, a letter with its accent in one or in two code points:
    /// such an object is refused whole, never read as one of the two.
    func testADuplicateKeyIsRefused() {
        XCTAssertNil(parse(#"{"a":1,"a":2}"#))
        XCTAssertNil(parse(#"{"a":1,"\u0061":2}"#))
        XCTAssertNil(parse(#"{"\u00e9":1,"e\u0301":2}"#))
        XCTAssertNotNil(parse(#"{"a":{"a":1},"b":{"a":1}}"#))
    }

    func testTheReaderRefusesWhatIsNotStrictJson() {
        let bad = [
            "", " ", "{", "[1,]", "{\"a\":1,}", "01", "1.", ".5", "-", "+1", "1e", "NaN", "Infinity", "1e999", "tru", "nul", "\"open",
            #""\x""#, #""\u12""#, "'a'", "{a:1}", "1 2", "[1]x", #""\ud800""#, #""\udc00x""#, String(repeating: "[", count: 66),
            String(repeating: "[", count: 66) + String(repeating: "]", count: 66),
        ]
        for text in bad { XCTAssertNil(parse(text), text) }
        XCTAssertNil(StrictJson.parse([0x22, 0x61, 0x01, 0x22]), "a control character")
        XCTAssertNil(StrictJson.parse([0x22, 0xFF, 0x22]), "not UTF-8")
        XCTAssertNil(StrictJson.parse([0xEF, 0xBB, 0xBF, 0x31]), "a byte order mark")
    }
}
