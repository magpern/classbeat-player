import XCTest
import Security
@testable import App

// The Keychain store (issue #896): a generic password bound to the passcode, on this device only,
// never synced; a Keychain that refuses means no pairing and nothing kept anywhere else.
final class KeychainSecretStoreTests: XCTestCase {
    private let text = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: nil, accountId: Accounts.a).text()!
    /// What an ended pairing leaves: no token, no account.
    private let word = Data("unpaired".utf8)

    func testTheTokenIsAGenericPasswordOnlyWhilePasscodeSetOnThisDevice() {
        let keychain = FakeKeychain()
        XCTAssertTrue(KeychainSecretStore(keychain: keychain).save(text))
        XCTAssertFalse(keychain.added.isEmpty)
        for q in keychain.added {
            XCTAssertEqual(q[kSecClass as String] as? String, kSecClassGenericPassword as String)
            XCTAssertEqual(q[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
            XCTAssertEqual(q[kSecAttrSynchronizable as String] as? Bool, false)
            XCTAssertEqual(q[kSecAttrService as String] as? String, KeychainSecretStore.service)
        }
    }

    func testTheRecordRoundTrips() {
        let keychain = FakeKeychain()
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertNil(store.load())
        XCTAssertTrue(store.save(text))
        XCTAssertEqual(store.load(), text)
        XCTAssertTrue(store.save(text))
        XCTAssertEqual(store.load(), text)
        store.delete()
        XCTAssertNil(store.load())
        XCTAssertEqual(keychain.items, [KeychainSecretStore.account: word])
    }

    /// The word is written in the one change that takes the token out, and a new token takes its place the same way,
    /// so the app stopped at any point has the one or the other (issue #1240).
    func testEndingAPairingAndKeepingTheNextOneAreOneChangeEach() {
        let keychain = FakeKeychain()
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertTrue(store.save(text))
        keychain.log = []
        store.delete()
        XCTAssertEqual(keychain.log, ["update"])
        XCTAssertTrue(store.unpaired())
        keychain.log = []
        XCTAssertTrue(store.save(text))
        XCTAssertEqual(keychain.log.filter { $0 != "copy" }, ["update"])
        XCTAssertFalse(store.unpaired())
        XCTAssertEqual(store.load(), text)
        XCTAssertEqual(keychain.added.count, 1)
    }

    func testOnlyAPairingTheAppEndedWithNoneKeptSinceIsCertainToBeNone() {
        let keychain = FakeKeychain()
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertFalse(store.unpaired(), "not found is not ended")
        XCTAssertTrue(store.save(text))
        XCTAssertFalse(store.unpaired())
        // Lost without the app, as when the passcode is removed.
        keychain.items = [:]
        XCTAssertNil(store.load())
        XCTAssertFalse(store.unpaired())
        XCTAssertTrue(store.save(text))
        store.delete()
        XCTAssertTrue(store.unpaired())
        for fault in [errSecInteractionNotAllowed, errSecNotAvailable, errSecItemNotFound] {
            keychain.copyFaults = [fault, fault]
            XCTAssertNil(store.load())
            XCTAssertFalse(store.unpaired(), "\(fault)")
        }
        XCTAssertTrue(store.unpaired())
    }

    func testAnItemThatCannotBeChangedIsRemovedAndTheWordWrittenAfterIt() {
        let keychain = FakeKeychain()
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertTrue(store.save(text))
        keychain.updateStatus = errSecInteractionNotAllowed
        store.delete()
        XCTAssertEqual(keychain.items, [KeychainSecretStore.account: word])
        // With no word either, the token is gone and nothing is certain.
        keychain.items = [KeychainSecretStore.account: Data(text.utf8)]
        keychain.addStatus = errSecInteractionNotAllowed
        store.delete()
        XCTAssertTrue(keychain.items.isEmpty)
        XCTAssertFalse(store.unpaired())
        // With nothing working the token stays, and is no ended pairing.
        keychain.items = [KeychainSecretStore.account: Data(text.utf8)]
        keychain.deleteStatus = errSecInteractionNotAllowed
        store.delete()
        XCTAssertEqual(store.load(), text)
        XCTAssertFalse(store.unpaired())
    }

    /// A token that cannot be read back is given to the backend again, so it never stays: what was there before does.
    func testASaveThatCannotBeReadBackLeavesWhatWasThereBefore() {
        let other = PairingRecord(origin: FakeBackend.origin, token: Secrets.token("C"), email: nil, accountId: Accounts.b).text()!
        for before in [text, nil] {
            let keychain = FakeKeychain()
            let store = KeychainSecretStore(keychain: keychain)
            XCTAssertTrue(store.save(text))
            if before == nil { store.delete() }
            keychain.copyFaults = [nil, errSecInteractionNotAllowed]
            XCTAssertFalse(store.save(other))
            XCTAssertEqual(store.load(), before)
            XCTAssertEqual(store.unpaired(), before == nil)
            // Nor is an item written over that cannot be read to begin with.
            keychain.copyFaults = [errSecInteractionNotAllowed]
            keychain.log = []
            XCTAssertFalse(store.save(other))
            XCTAssertEqual(keychain.log, ["copy"])
            XCTAssertEqual(store.load(), before)
        }
    }

    /// Keeping the account's id on a pairing already stored (issue #1133) changes the one item in place: a
    /// refusal leaves the pairing as it was, and the item keeps the access class it was added with.
    func testASaveThatFailsLeavesTheRecordKeptBefore() {
        let keychain = FakeKeychain()
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertTrue(store.save(text))
        let other = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: nil, accountId: Accounts.b).text()!
        keychain.updateStatus = errSecInteractionNotAllowed
        XCTAssertFalse(store.save(other))
        XCTAssertEqual(store.load(), text)
        keychain.updateStatus = errSecSuccess
        XCTAssertTrue(store.save(other))
        XCTAssertEqual(store.load(), other)
        XCTAssertEqual(keychain.added.count, 1)
        XCTAssertFalse(keychain.log.contains("delete"))
    }

    func testARefusingKeychainMeansNoPairingAndNothingKept() {
        let keychain = FakeKeychain()
        keychain.addStatus = errSecInteractionNotAllowed
        let store = KeychainSecretStore(keychain: keychain)
        XCTAssertFalse(store.available())
        XCTAssertFalse(store.save(text))
        XCTAssertNil(store.load())
        XCTAssertTrue(keychain.items.isEmpty)

        // Through the service: no start call, so no token to keep.
        let rig = PairingRig(store: store)
        rig.service.begin()
        XCTAssertEqual(rig.backend.requests.count, 0)
        XCTAssertEqual(rig.service.view(), .unpaired(notice: .noKeychain))
        XCTAssertTrue(keychain.items.isEmpty)
    }

    func testAvailableLeavesNoProbeBehind() {
        let keychain = FakeKeychain()
        XCTAssertTrue(KeychainSecretStore(keychain: keychain).available())
        XCTAssertTrue(keychain.items.isEmpty)
        XCTAssertEqual(keychain.added.first?[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
    }

    func testAProbeLeftByAnEarlierLaunchDoesNotReadAsNoPasscode() {
        let keychain = FakeKeychain()
        keychain.items["probe"] = Data([0])
        XCTAssertTrue(KeychainSecretStore(keychain: keychain).available())
        XCTAssertTrue(keychain.items.isEmpty)
    }

    func testDeleteAllTriesEveryClassSyncedOrNot() {
        let keychain = FakeKeychain()
        keychain.items = ["device": Data(text.utf8)]
        XCTAssertTrue(KeychainSecretStore.deleteAll(keychain))
        XCTAssertTrue(keychain.items.isEmpty)
        let classes = keychain.deleted.compactMap { $0[kSecClass as String] as? String }
        XCTAssertEqual(Set(classes), Set([
            kSecClassGenericPassword, kSecClassInternetPassword, kSecClassCertificate, kSecClassKey, kSecClassIdentity,
        ].map { $0 as String }))
        for q in keychain.deleted {
            XCTAssertEqual(q[kSecAttrSynchronizable as String] as? String, kSecAttrSynchronizableAny as String)
            XCTAssertNil(q[kSecAttrAccount as String])
        }
    }

    func testDeleteAllFailsWhenAClassCannotBeEmptiedButTriesThemAll() {
        let keychain = FakeKeychain()
        keychain.deleteStatus = errSecInteractionNotAllowed
        XCTAssertFalse(KeychainSecretStore.deleteAll(keychain))
        XCTAssertEqual(keychain.deleted.count, 5)
    }

    /// The real Keychain: an item of the app is gone after deleteAll. The simulator without a
    /// signed host has no Keychain entitlement (-34018); the test is skipped there, never passed.
    func testDeleteAllEmptiesTheRealKeychain() throws {
        let keychain = SystemKeychain()
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "org.classbeat.player.test",
            kSecAttrAccount as String: "wipe",
            kSecValueData as String: Data("x".utf8),
        ]
        let status = keychain.add(item)
        if status == errSecMissingEntitlement { throw XCTSkip("no Keychain entitlement on this simulator") }
        XCTAssertTrue(status == errSecSuccess || status == errSecDuplicateItem, "add: \(status)")
        XCTAssertTrue(KeychainSecretStore.deleteAll(keychain))
        let found = keychain.copy([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "org.classbeat.player.test",
            kSecAttrAccount as String: "wipe",
            kSecReturnData as String: true,
        ])
        XCTAssertEqual(found.0, errSecItemNotFound)
    }
}
