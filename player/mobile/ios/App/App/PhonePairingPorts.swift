import UIKit

// The pairing's ports on the phone (issue #896, ADR 0016 section 4): a monotonic clock, the main
// queue's timer, Safari for the pairing page, and the class cache. Sign-in on the site opens in
// Safari, never in the app's web view: the page holds the site's own sign-in, which the app must
// never see.
final class PhonePairingPorts: PairingPorts {
    private let cache: ClassCache
    private let work: ClassWork
    private let browser: OutsideBrowser

    init(cache: ClassCache, work: ClassWork = ClassQueue.shared, browser: OutsideBrowser) {
        self.cache = cache
        self.work = work
        self.browser = browser
    }

    func now() -> Int {
        Int(clock_gettime_nsec_np(CLOCK_MONOTONIC) / 1_000_000)
    }

    func at(_ time: Int, _ run: @escaping () -> Void) {
        let delayMs = max(0, time - now())
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: run)
    }

    func openPage(_ page: String) -> Bool {
        guard let url = URL(string: page), url.scheme == "https" || url.scheme == "http" else { return false }
        browser.open(url)
        return true
    }

    func forgetCache() {
        // A wipe that fails is no failure here: the cache serves nobody until a wipe has finished, and the
        // wipe is tried again before anything is read, for the same account too (ClassCache.claim). If the app
        // stops before any of it went, the cache is whole and still names its account, the only one it serves.
        // Done when this returns: nothing asked for before it is still under way, and what is asked for after it
        // finds the cache wiped.
        work.now { try? cache.clear() }
    }
}
