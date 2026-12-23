// Generated from schema/class-format/v1 and schema/pairing-api/v1: the XCTest bundle reads no file, so
// the examples are written out here, compact. A node test (test/ios-classes.test.ts) holds these tables to
// the schema; regenerate them when the examples change.
enum ClassExamples {
    /// (example, its content hash, its document).
    static let documents: [(name: String, hash: String, text: String)] = [
        ("document-removed-false.json", "sha256:e0d3337d7c9e0dbda42e06dd6edfa8205b735adb464d7e04fc07365b858f28c5", #"{"format_version":"1.0","class":{"title":"Quick spin","description":"Six minutes, no music.","sport":"cycling","length_ms":360000},"music":{"source":"none","design_crossfade_ms":0,"song_timing":"missing"},"zone_scale":[{"zone":1,"name":"Recovery","ftp_pct":[0,55],"rpe":[1,2]},{"zone":2,"name":"Endurance","ftp_pct":[56,75],"rpe":[3,4]},{"zone":3,"name":"Tempo","ftp_pct":[76,90],"hrmax_pct":[75,85],"rpe":[5,6]},{"zone":4,"name":"Threshold","ftp_pct":[91,105],"rpe":[7,8]},{"zone":5,"name":"VO2 max","ftp_pct":[106,120],"rpe":[9,10]}],"totals":{"length_ms":360000,"time_in_zone_ms":{"1":120000,"2":0,"3":180000,"4":0,"5":60000}},"intervals":[{"start_ms":0,"length_ms":120000,"zone":1,"cadence":{"from":80,"to":90},"position":"seated","cue":"Warm up easy"},{"start_ms":120000,"length_ms":180000,"zone":3,"cadence":{"from":90,"to":100},"position":"seated","cue":"Find your rhythm"},{"start_ms":300000,"length_ms":60000,"zone":5,"cadence":"beat","position":"standing","cue":""}],"songs":[]}"#),
        ("document.json", "sha256:e0d3337d7c9e0dbda42e06dd6edfa8205b735adb464d7e04fc07365b858f28c5", #"{"format_version":"1.0","class":{"title":"Quick spin","description":"Six minutes, no music.","sport":"cycling","length_ms":360000},"music":{"source":"none","design_crossfade_ms":0,"song_timing":"missing"},"zone_scale":[{"zone":1,"name":"Recovery","ftp_pct":[0,55],"rpe":[1,2]},{"zone":2,"name":"Endurance","ftp_pct":[56,75],"rpe":[3,4]},{"zone":3,"name":"Tempo","ftp_pct":[76,90],"hrmax_pct":[75,85],"rpe":[5,6]},{"zone":4,"name":"Threshold","ftp_pct":[91,105],"rpe":[7,8]},{"zone":5,"name":"VO2 max","ftp_pct":[106,120],"rpe":[9,10]}],"totals":{"length_ms":360000,"time_in_zone_ms":{"1":120000,"2":0,"3":180000,"4":0,"5":60000}},"intervals":[{"start_ms":0,"length_ms":120000,"zone":1,"cadence":{"from":80,"to":90},"position":"seated","cue":"Warm up easy"},{"start_ms":120000,"length_ms":180000,"zone":3,"cadence":{"from":90,"to":100},"position":"seated","cue":"Find your rhythm"},{"start_ms":300000,"length_ms":60000,"zone":5,"cadence":"beat","position":"standing","cue":""}],"songs":[]}"#),
    ]

    /// (example, the device answer): every one that is only about the account's id. Those under "valid" name one.
    static let devices: [(name: String, text: String)] = [
        ("invalid/account-id-email.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":"rider@example.com"}"#),
        ("invalid/account-id-empty.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":""}"#),
        ("invalid/account-id-inside-device.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00","account_id":"11111111-1111-4111-8111-111111111111"}}"#),
        ("invalid/account-id-missing.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"}}"#),
        ("invalid/account-id-not-random.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":"11111111-1111-5111-8111-111111111111"}"#),
        ("invalid/account-id-null.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":null}"#),
        ("invalid/account-id-number.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":42}"#),
        ("invalid/account-id-too-long.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":"11111111-1111-4111-8111-1111111111110"}"#),
        ("invalid/account-id-upper-case.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"}"#),
        ("valid/with-account-id.json", #"{"device":{"name":"Studio PC","platform":"linux","version":"1.0.0","paired_at":"2026-11-01T10:00:00+00:00"},"account_id":"11111111-1111-4111-8111-111111111111"}"#),
    ]
}
