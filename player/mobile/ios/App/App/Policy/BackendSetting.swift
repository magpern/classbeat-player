// The iOS build's backend address (issue #1143, ADR 0016 section 4), fixed here in native code: an
// HTTPS origin such as "https://player.example.test", or loopback HTTP in a debug build only. Empty means
// none: the app then pairs nothing and says the server could not be reached. OriginPolicy reads it,
// so anything else counts as empty. player/mobile/test/ios-transport.test.ts lets only an empty or an
// HTTPS address be committed.
enum BackendSetting {
    static let backendOrigin = ""
}
