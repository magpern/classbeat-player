import Foundation
import Security

// The pairing record in the Keychain (issue #896, ADR 0016 section 4): one generic password, only
// readable while the phone is unlocked, only while it has a passcode, never synced and never in a
// backup restored to another phone (`WhenPasscodeSetThisDeviceOnly`). If the Keychain refuses it,
// the phone does not pair: there is no other place the token is ever kept.
//
// When the app ends a pairing it writes a fixed word in the item's place, in the one change that takes the
// token out (issue #1240). Only that word says for certain that the phone is unpaired: an item that is not
// found or cannot be read says nothing, as a locked phone or a removed passcode gives those too.

/// The four Keychain calls, behind a protocol so a test can refuse or record each one.
protocol KeychainCalls: AnyObject {
    func add(_ query: [String: Any]) -> OSStatus
    func update(_ query: [String: Any], _ attributes: [String: Any]) -> OSStatus
    func copy(_ query: [String: Any]) -> (OSStatus, Data?)
    func delete(_ query: [String: Any]) -> OSStatus
}

/// The real Keychain.
final class SystemKeychain: KeychainCalls {
    func add(_ query: [String: Any]) -> OSStatus {
        SecItemAdd(query as CFDictionary, nil)
    }

    func update(_ query: [String: Any], _ attributes: [String: Any]) -> OSStatus {
        SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    }

    func copy(_ query: [String: Any]) -> (OSStatus, Data?) {
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        return (status, out as? Data)
    }

    func delete(_ query: [String: Any]) -> OSStatus {
        SecItemDelete(query as CFDictionary)
    }
}

final class KeychainSecretStore: SecretStore {
    static let service = "org.classbeat.player.pairing"
    static let account = "device"
    private static let probe = "probe"
    /// In the item's place once its pairing was ended: it says nothing of the pairing, and is no record.
    private static let ended = "unpaired"

    private let keychain: KeychainCalls

    init(keychain: KeychainCalls) {
        self.keychain = keychain
    }

    private static func item(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    /// The query that adds an item: passcode-bound, this device only, never synced.
    static func addQuery(_ account: String, _ data: Data) -> [String: Any] {
        var q = item(account)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        q[kSecAttrSynchronizable as String] = false
        q[kSecValueData as String] = data
        return q
    }

    /// Adds and deletes a throwaway item: true only when the Keychain takes the access class (it
    /// refuses it on a phone without a passcode). A probe left by an earlier launch that stopped
    /// between the add and the delete is removed first, or its duplicate would read as "no
    /// passcode" for ever (issue #926).
    func available() -> Bool {
        _ = keychain.delete(Self.item(Self.probe))
        let added = keychain.add(Self.addQuery(Self.probe, Data([0]))) == errSecSuccess
        _ = keychain.delete(Self.item(Self.probe))
        return added
    }

    func save(_ text: String) -> Bool {
        let before = held()
        // Neither there nor missing, but unreadable now: what it holds is not known, so it is not replaced here.
        // A new pairing that was not saved is then ended by its caller, whose `delete` does replace it.
        guard before.status == errSecSuccess || before.status == errSecItemNotFound else { return false }
        // An item already there is changed in place, whole or not at all: a save that fails leaves the
        // pairing kept before (issue #1133). Its access class stays the one it was added with.
        let status = change(text)
        // Read back, so a save that did not land is a failure, not a token lost later.
        if status == errSecSuccess {
            if load() == text { return true }
            // What was there is put back. A new token never stays where there was no pairing.
            let back = before.text.map { change($0) == errSecSuccess } ?? false
            if !back, before.text == nil || before.text == Self.ended { takeOut() }
            return false
        }
        if status != errSecItemNotFound { return false }
        if keychain.add(Self.addQuery(Self.account, Data(text.utf8))) == errSecSuccess, load() == text { return true }
        takeOut()
        return false
    }

    func load() -> String? {
        let text = held().text
        return text == Self.ended ? nil : text
    }

    func unpaired() -> Bool { held().text == Self.ended }

    func delete() {
        if change(Self.ended) == errSecSuccess { return }
        // It is not there, or cannot be changed: the token goes in any case, and the word is written after it.
        takeOut()
        _ = keychain.add(Self.addQuery(Self.account, Data(Self.ended.utf8)))
    }

    /// What the item holds; no text when it is not there or could not be read, which only `status` tells apart.
    private func held() -> (status: OSStatus, text: String?) {
        var q = Self.item(Self.account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        let (status, data) = keychain.copy(q)
        guard status == errSecSuccess, let data = data else { return (status, nil) }
        return (status, String(data: data, encoding: .utf8))
    }

    private func change(_ text: String) -> OSStatus {
        keychain.update(Self.item(Self.account), [kSecValueData as String: Data(text.utf8)])
    }

    private func takeOut() {
        _ = keychain.delete(Self.item(Self.account))
    }

    /// Every class of Keychain item the app could have, synced or not.
    static let classes: [CFString] = [
        kSecClassGenericPassword, kSecClassInternetPassword, kSecClassCertificate, kSecClassKey, kSecClassIdentity,
    ]

    /// Deletes every Keychain item of the app, every class, synced or not. True only when each
    /// class is now empty; every class is tried even after one fails.
    static func deleteAll(_ keychain: KeychainCalls) -> Bool {
        var ok = true
        for c in classes {
            let q: [String: Any] = [kSecClass as String: c, kSecAttrSynchronizable as String: kSecAttrSynchronizableAny]
            let status = keychain.delete(q)
            if status != errSecSuccess && status != errSecItemNotFound { ok = false }
        }
        return ok
    }
}
