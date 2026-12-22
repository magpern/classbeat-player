import Foundation

// What a call's body says going out and coming back (issue #1143, ADR 0016 section 4): the part of
// TransportContract that needs JSON. Pure: Foundation's JSON and text types only.
extension TransportContract {
    private static let maxRetryAfterS = 3600

    /// The request's body as JSON, keys sorted, or nil for none.
    static func body(_ request: BackendRequest) -> Data? {
        guard let body = request.body else { return nil }
        return try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    /// `Retry-After` in whole seconds, at most an hour; nil when absent or not plain digits.
    static func retryAfter(_ raw: String?) -> Int? {
        guard let text = raw?.trimmingCharacters(in: .whitespaces), WholeMatch.matches(text, "[0-9]{1,5}"), let n = Int(text) else {
            return nil
        }
        return min(n, maxRetryAfterS)
    }

    /// The answer's body read as JSON, or nil when it is empty, too long or not JSON in UTF-8. A
    /// zero byte is never in JSON as UTF-8: with one, Foundation would guess at another encoding.
    static func readBody(_ bytes: Data, max: Int) -> Any? {
        guard !bytes.isEmpty, bytes.count <= max, !bytes.contains(0), String(data: bytes, encoding: .utf8) != nil else { return nil }
        return try? JSONSerialization.jsonObject(with: bytes, options: [.fragmentsAllowed])
    }
}
