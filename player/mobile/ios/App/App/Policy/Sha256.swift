// SHA-256 (FIPS 180-4), for a class's content hash (issue #1133, ADR 0003): a check that a document is
// the one the backend named, never a secret's. The phone's Swift may import no cryptography module
// (ADR 0016 section 8), so it is written out here and tested with the standard's own vectors
// (AppTests/CanonicalJsonTests.swift). Pure: no import at all.
enum Sha256 {
    private static let rounds: [UInt32] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]
    private static let start: [UInt32] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]
    private static let digits = Array("0123456789abcdef".utf8)

    /// The digest as 64 lower-case hex digits.
    static func hex(_ bytes: [UInt8]) -> String {
        // One bit set, zeros, then the length in bits, to a whole number of 64-byte blocks.
        var padded = bytes
        padded.append(0x80)
        while padded.count % 64 != 56 { padded.append(0) }
        let bits = bytes.count * 8
        for shift in (0..<8).reversed() { padded.append(UInt8(truncatingIfNeeded: bits >> (shift * 8))) }

        let rounds = Self.rounds
        var hash = start
        var words = [UInt32](repeating: 0, count: 64)
        var block = 0
        while block < padded.count {
            mix(padded, block, &words, &hash, rounds)
            block += 64
        }

        var out: [UInt8] = []
        for word in hash {
            for shift in (0..<8).reversed() { out.append(digits[Int((word >> UInt32(shift * 4)) & 15)]) }
        }
        return String(decoding: out, as: UTF8.self)
    }

    private static func turn(_ x: UInt32, _ n: UInt32) -> UInt32 { (x &>> n) | (x &<< (32 &- n)) }

    /// One 64-byte block, from `at`, into the hash. A list hashes every class file (issue #1215), so this is the
    /// app's most repeated code: plain counting loops, and each word is taken from its list no more than it must be.
    private static func mix(_ bytes: [UInt8], _ at: Int, _ w: inout [UInt32], _ hash: inout [UInt32], _ rounds: [UInt32]) {
        var (a, b, c, d) = (hash[0], hash[1], hash[2], hash[3])
        var (e, f, g, h) = (hash[4], hash[5], hash[6], hash[7])
        var i = 0
        while i < 64 {
            let word: UInt32
            if i < 16 {
                let j = at &+ i &* 4
                let high = UInt32(bytes[j]) &<< 24 | UInt32(bytes[j &+ 1]) &<< 16
                word = high | UInt32(bytes[j &+ 2]) &<< 8 | UInt32(bytes[j &+ 3])
            } else {
                let early = w[i &- 15], late = w[i &- 2]
                let s0 = turn(early, 7) ^ turn(early, 18) ^ (early &>> 3)
                let s1 = turn(late, 17) ^ turn(late, 19) ^ (late &>> 10)
                word = w[i &- 16] &+ s0 &+ w[i &- 7] &+ s1
            }
            w[i] = word
            let s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)
            let choice = (e & f) ^ (~e & g)
            let t1 = h &+ s1 &+ choice &+ rounds[i] &+ word
            let s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)
            let most = (a & b) ^ (a & c) ^ (b & c)
            h = g
            g = f
            f = e
            e = d &+ t1
            d = c
            c = b
            b = a
            a = t1 &+ s0 &+ most
            i = i &+ 1
        }
        hash[0] = hash[0] &+ a
        hash[1] = hash[1] &+ b
        hash[2] = hash[2] &+ c
        hash[3] = hash[3] &+ d
        hash[4] = hash[4] &+ e
        hash[5] = hash[5] &+ f
        hash[6] = hash[6] &+ g
        hash[7] = hash[7] &+ h
    }
}
