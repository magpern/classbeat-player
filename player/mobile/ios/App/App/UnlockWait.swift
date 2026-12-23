import UIKit

// The app's screen is made only while the phone is unlocked (issue #1244). The system may start the app
// before the phone's first unlock, or while it is locked, when neither the pairing nor the classes can be
// read. What cannot be read then must not look like a phone with no pairing, so until the unlock nothing is
// read, deleted, shown or paired. Main thread only.

/// Whether what the app keeps can be read now, and a word when that may have changed.
protocol PhoneData: AnyObject {
    var readable: Bool { get }
    func watch(_ changed: @escaping () -> Void)
    func unwatch()
}

final class UnlockWait {
    private let phone: PhoneData
    private var run: (() -> Void)?

    init(_ phone: PhoneData) {
        self.phone = phone
    }

    deinit {
        phone.unwatch()
    }

    /// Runs `run` once: now when the phone is unlocked, or else when it is.
    func whenReadable(_ run: @escaping () -> Void) {
        self.run = run
        // Watched first, so an unlock between the two is not missed.
        phone.watch { [weak self] in self?.look() }
        look()
    }

    private func look() {
        guard phone.readable, let run = run else { return }
        self.run = nil
        phone.unwatch()
        run()
    }
}

/// The real phone. Without a passcode it is always readable.
final class SystemPhoneData: PhoneData {
    /// The phone was locked when this app was started (AppDelegate), whatever it is now.
    static var startedLocked = false

    private let center: NotificationCenter
    private var changed: () -> Void = {}

    init(_ center: NotificationCenter = .default) {
        self.center = center
    }

    var readable: Bool { UIApplication.shared.isProtectedDataAvailable }

    func watch(_ changed: @escaping () -> Void) {
        self.changed = changed
        // The unlock itself, and the app coming to the front, which only an unlocked phone does.
        for name in [
            UIApplication.protectedDataDidBecomeAvailableNotification,
            UIApplication.willEnterForegroundNotification,
            UIApplication.didBecomeActiveNotification,
        ] {
            center.addObserver(self, selector: #selector(heard), name: name, object: nil)
        }
    }

    func unwatch() {
        center.removeObserver(self)
        changed = {}
    }

    @objc private func heard() {
        changed()
    }
}
