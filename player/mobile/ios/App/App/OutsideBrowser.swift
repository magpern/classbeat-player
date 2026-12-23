import UIKit

// The one way the app opens a page outside itself (issue #1165): the navigation's tapped https link
// (LockedNavigation) and the pairing page (PhonePairingPorts). The shell hands both the real one. A test
// hands them a fake that records the address and opens nothing, and may not name the real one
// (test/ios-reach.ts).

protocol OutsideBrowser: AnyObject {
    func open(_ page: URL)
}

/// The phone's browser.
final class SafariBrowser: OutsideBrowser {
    func open(_ page: URL) {
        UIApplication.shared.open(page, options: [:], completionHandler: nil)
    }
}
