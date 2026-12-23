# 0016. The iOS app: the same Capacitor app, on the manual clock

Status: Accepted (Reviewer PASS in #892; built on fakes and verified at ce6f47a). Runs on a real iPhone
or iPad, signing and the App Store wait for the owner (docs/owner.md, plan decision 9); until then
everything is built and tested in CI on the iOS simulator and run by the owner on an Apple silicon
Mac.

## Context

Plan phase PL12, amended by the owner on 2026-11-24: "iOS after the Android app is finished",
built and tested in CI on the iOS simulator and run by the owner on an Apple silicon Mac, with
checks on a real iPhone or iPad later. "The same app, with rider mode reading sensors natively,
with the manual clock unless decision 15 clears a follower."

The Android app is done on fakes (Verifier, 2026-11-26, at 27316e5). ADR 0011 describes it: one
Capacitor app with two modes, a locked-down web view, named intents, the device token kept in
native code, a follower through Android's media sessions, Bluetooth notifications only, and rule
guards over all of `player/mobile/`. ADR 0011 says iOS follows "with the same web code and its own
plugins".

Facts that shape iOS:
- iOS gives no app another app's playback, so the Android follower has no iOS equivalent.
  Whether an iOS follower may use Spotify's own iOS SDK is open with the owner (decision 15).
- There is no Apple Developer membership yet (decision 9). Without it, CI can build for the
  simulator only, and nothing can be installed on someone else's device.
- `player/mobile/ios/` does not exist, `@capacitor/ios` is not installed, and CI has no macOS job.

The product rules that bind this work (plan section 3): rule 1 (the player only displays the
class), rule 2 (no equipment control), rule 3 (no Spotify audio), rule 12 (no camera), rules 13
to 15 (rider data flows one way, the join code carries a session identifier only, no team games).

## Decision

### 1. One app, the same web code

The iOS app is the Android app's Capacitor project with its iOS platform added:
`player/mobile/ios/`, `@capacitor/ios` pinned to the same version as `@capacitor/android`. The web
bundle is the one Android uses, unchanged. Native plugins are written in **Swift**, with the same
plugin names and the same named intents as on Android (ADR 0011, section 3), so the TypeScript
bridge in `player/mobile/src/modes/bridge.ts` serves both. Pure rules (`policy/` on Android) get
Swift twins, tested with the same tables.

Every part of ADR 0011 that is not about Android applies unchanged: the two modes and how they
switch (section 1), named intents only and split by mode (section 3), no token in any answer to the
web view (section 3), the rule guards (section 8, extended in section 8 below).

The minimum iOS version is 16, a build setting that can move.

### 2. The web view is locked down

ADR 0011, section 4, carried to WKWebView:
- It loads only the files bundled in the app. `server.url` is never set, there is no
  `allowNavigation` entry, navigation away from the bundle is refused, and links meant for a
  browser open in Safari.
- The same Content Security Policy constant as the desktop and Android, compared by the same test.
- **Plugins: an allowlist, including the core ones.** Capacitor's iOS bridge registers core plugins
  by itself (the first pull request lists them for the pinned version). Each is removed or
  disabled so none is callable from the page; a test fails on any registered name not on the
  allowlist.
- Web view inspection (`isInspectable`) is on only in debug builds; CI checks the release
  configuration.
- **Info.plist and entitlements: an allowlist.** A test reads them and fails on any key not on the
  list. The list names `NSFaceIDUsageDescription` (section 3) and `UIApplicationSceneManifest`
  (section 6) besides Capacitor's own keys. Never a camera, microphone, photo library or location usage key (rule 12). No
  `NSAllowsArbitraryLoads`; App Transport Security allows only HTTPS, with a loopback exception
  in debug builds only. No background modes. No entitlements beyond the default (no iCloud, no app
  groups, no associated domains).

### 3. The device token, pairing and the screen lock

- Pairing is the desktop's and Android's (ADR 0002, ADR 0011 section 5). Sign-in on the site opens
  in Safari, never in the app's web view.
- The device token never enters the web view's JavaScript. It is stored in the **Keychain** as a
  generic password with `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`: not synced to iCloud,
  not restored to another device from a backup, readable only while the device is unlocked, and
  deleted by iOS if the passcode is removed. If the Keychain refuses, the app does not pair; there
  is no plain-text fallback.
- **Uninstalling forgets the pairing.** On iOS, Keychain items outlive an uninstall, so ADR 0011
  section 5's "uninstalling removes it" does not hold by itself. On launch, before anything reads
  the Keychain, the app looks for a first-launch marker in `UserDefaults` (which an uninstall
  deletes). With no marker, it deletes every Keychain item of the app, then writes the marker, and
  starts unpaired and in rider mode. A test covers it: a stored token with no marker is gone after
  launch.
  *(As built, #1248 and #1254, 2026-12-23. This replaces the marker described above. It has not been
  run on a real iPhone or iPad.)*
  - The app's screen is made only while the phone is unlocked. Until then the window is empty, and
    nothing is read, deleted, served or paired. While it waits, the app looks again at the unlock and
    each time it comes to the front.
  - The mark of an earlier launch is an empty file, `opened`, in Application Support, with no file
    protection. An uninstall deletes it. It is in backups and says only that the app was opened
    once. A restored or transferred phone gets the mark, but neither the token nor the classes.
  - Only "no such file" counts as missing. Any other error deletes nothing, and nothing pairs until a
    later start.
  - With the file missing, `UserDefaults` is read again from the disk, and the mark that earlier
    versions kept there still counts. A missing one is believed only if the class folder is certainly
    missing too. Then every Keychain item of the app is deleted, and the file is made and flushed
    before any pairing can be kept. If the class folder is there, or cannot be checked, nothing is
    deleted, and the app cannot pair until a start in which the old mark can be read.
  - The class folder is made only after the check has passed, so a first launch that was cut short,
    or whose wipe or mark failed, is done again.
  - The `UserDefaults` mark is now made only on a first launch. A mark file with no `UserDefaults`
    mark beside it is flushed again at each start before it is trusted.
  - Accepted limit: a phone where an earlier version never made its mark, but made the class folder,
    cannot pair until the app is reinstalled. No version had been released.
  - Assumed, not seen on a device: when `UserDefaults` wrongly reads empty, the earlier version's
    class folder is there; the disk reports a missing file correctly; the real order of events at a
    first unlock; and that an uninstall, a backup and a restore treat these files and the token as
    Apple documents.
- The mode is held in native code, in storage the web view cannot reach, exactly as on Android.
  *(As built, #1254 and #1256, 2026-12-23; ADR 0011, section 1, has the order of a switch. It has
  not been run on a real iPhone or iPad.)*
  - The mode is stored in `UserDefaults`. A switch under way is marked by a flag there and by an
    empty file, `switching`, with no file protection, flushed with its folder before anything of the
    switch changes.
  - At a start the switch counts as cut short when the file is there or cannot be checked, when the
    flag is set, or when `UserDefaults` hold neither a mode nor the first-launch mark. Any doubt
    drops every part again and opens rider mode. That may cost the numbers "Remember on this phone"
    keeps, never the pairing or a class.
  - The switch mark is checked before the mode is read: when its file is missing, `UserDefaults` is
    first read from the disk again.
  - Every entry into instructor mode asks for the device owner's authentication.
  - The mode holder keeps its screen only weakly. When the system takes the scene back, the mode
    holder closes, and so do the class work and the rider's session.
  - Accepted limit: on a full disk the file may not be made. The flag alone then marks the switch,
    and a power loss during it may lose the flag.
- **Entering instructor mode on a paired device** asks for the device owner's authentication
  through LocalAuthentication (`deviceOwnerAuthentication`: Face ID, Touch ID or the passcode),
  every time, as ADR 0011 section 1 says. With no passcode set, the app does not enter instructor
  mode and says a passcode is needed. A failed or cancelled check stays in rider mode.
- The class cache is kept in the app's Application Support folder, excluded from backup.
- *(As built, #1243, 2026-12-23.)* **An unpairing that was stopped is finished at a later start.**
  - Ending a pairing (unpaired here, revoked or unknown on the site, or a stored record that is not
    one) writes a fixed word in the Keychain item's place, in the one change that takes the token
    out. The word is the same after every pairing and holds no account or token. Keeping the next
    pairing replaces it. When the item cannot be changed, it is deleted and the word is added after
    it.
  - A start with no pairing that finds the word removes the classes, before a new pairing can begin.
    With no stored record, only the word counts: an item that is not found, a locked phone, a removed
    passcode or any other Keychain error removes nothing. So an app stopped after it deleted the
    item itself and before it added the word removes nothing at its next start; another account's pairing wipes first.
  - One limit is accepted, as on Android (ADR 0011, section 5): that a wipe has not finished is
    remembered only by the cache object, which each new scene makes afresh.
  - The word has not been tried on a real Keychain or device. Its tests use a fake Keychain.

### 4. Backend calls (approved by the owner, 2026-12-22)

The guards (ADR 0011, section 8) ban network use in native code. The owner's exception for
Android (#649, 2026-11-26) names one Kotlin file. On 2026-12-22 the owner approved the same
exception for iOS (docs/owner.md): one Swift file for the calls (`BackendTransport.swift`:
`URLSession` with an ephemeral configuration, only the backend origin fixed in the build, no
redirects, a 64 KiB answer limit, a 10 s timeout, no relaxed certificate or host checks) and one
Swift file holding the rider socket to the same origin. The guards name those two files, one in
#1143 and one in #1144; every other Swift file keeps the full network check.

*(As built, #1143, 2026-12-22.)* The calls file exists: `BackendTransport.swift`, with
`HttpsBackendTransport` on `URLSession`, one ephemeral session per call, no cache, cookie or
credential store, no followed redirect, a 64 KiB limit on every answer and 10 s for the whole call.
The system alone judges certificates: the file has no challenge method, and a guard bans one. The
backend address is `BackendSetting.backendOrigin`, fixed in native code and **empty as committed**.
With none, the shell wires `OfflineTransport` and the app pairs nothing and says the server could not
be reached. A release build takes HTTPS only; a debug build may also take loopback HTTP, which the
debug Info plist allows for `localhost` only. The shell makes the transport in one place. The app's
Swift has no logging call, and its guards are allowlists (`player/mobile/test/ios-transport.test.ts`).

*(As built, #1144, 2026-12-23.)* The rider socket exists: `RiderSocket.swift`, one WebSocket to
`/api/live/ws` on the same fixed origin. It uses an ephemeral session with no cache, cookie or
credential store, follows no redirect, leaves certificates to the system, takes no frame over
64 KiB (a larger one ends the link, which then connects again) and logs nothing. The rider token is
in neither the address nor a header. A release build connects over TLS; a debug build may also use
plain `ws` to this machine. The join, `POST /api/live/join`, is one more fixed call and goes through
`BackendTransport.swift`. What a link does with its connection is pure code
(`Policy/LiveRiderTransport.swift`): a link that does not open within 10 s is lost, as is one that
brings nothing for 10 s while the instructor is in. With no backend address, as committed, the shell
wires `OfflineRiderTransport` and rider mode stays offline.

Only a real device and a real backend can show these, and none has been tried:
- the system sends the `Origin` header as set (the server refuses a rider without it);
- the close codes 4401, 4403 and 4409 arrive as sent, and in which order with the read error;
- a lost network, a change from Wi-Fi to mobile, the lock screen and a return from the background;
- a server with an untrusted certificate is refused.

The Android app has the same connection (#1171; ADR 0011, section 8).

*(As built, #1133, 2026-12-23.)* Class sync exists and uses the same transport file. The cache
belongs to one account: a state file holds the account id of the contract, the cursor and the
markers, and every read and write is checked against the paired account. When the account changes, or
the pairing ends, the state file is deleted first and the classes after it, so a wipe that is cut
short leaves nothing that can be served, and the next sync starts from the beginning. Class files are
readable only while the phone is unlocked, and the folder is left out of backups (section 3). A class
over 64 KiB is skipped and the list says that it is incomplete; an unreadable
answer about one class marks it as missing and keeps the cursor before its page. The other classes
are still fetched, the list says "Sync is waiting", and each later sync asks again: on load, after a
new pairing, or on coming to the front, at most once a minute. A 401, 403, 429 or no connection stops
the sync (#1197; ADR 0011, section 5). One class file that cannot be read does not fail the sync, nor
the list while another can be read. After a full sync such a file goes too when the server did not list
its class (#1209; ADR 0011, section 5). On a locked phone the state file cannot be read, so the list
says "could not be read" and comes back at the next read after unlocking (#1179). A row of a
known format carries the class's own source word, and the page decides what it knows (#1209). Only `FileClassCache.swift` may read or write class files, and an
allowlist of exact lines guards it (`player/mobile/test/ios-files.ts`). A damaged class file is
kept as the mark, the list says that it is incomplete, and the next sync asks for the class again
(#1184, #1191).

*(As built, #1185, 2026-12-23.)* Everything that reads or changes the saved classes runs on one queue
(`ClassQueue`), off the main thread and in the order asked for.

- Each class file is read once per list (#1245, below, says when it is also parsed). The main thread
  waits for the queue only for an unpairing or a closing screen, and a long read then ends at the
  next file.
- The cache is claimed for the account in the same step as the read, and the pairing is checked again
  when the answer is delivered. What was read for an earlier pairing is dropped, and a closed screen is
  never answered. An unpairing waits for the work asked for before it, so no write can come after it.
- Every file, a class or the state, is written as `<name>.tmp`, flushed and then renamed. The names of
  the class files, and removals, are flushed before the state is written, and the state's own name
  after it. On a wipe, the state's deletion is flushed before the first class goes. When a flush
  before the state takes its name fails, the cursor stays and the next sync does the work again. If
  only the last flush fails, the classes that the state counts are already on the disk.
- The flush is the system's plain `fsync`. It empties the phone's memory, not a memory inside the disk
  itself.
- Measured in CI's simulator with 200 classes of 45 KB: the main thread stands still for 20 ms instead
  of 4632, and the list is answered after 4563 ms instead of 4620. Listing faster on both phones and
  the same queue on Android came after it (#1231, #1245; ADR 0011, section 5).

*(As built, #1245, 2026-12-23.)* Beside each class file `FileClassCache.swift` keeps a small row file.

- A list hashes each class file and uses the kept row only when the row file is whole, of this
  version, and made of those very bytes (size and SHA-256). Otherwise the class is read in full, and
  the row file is written again. Failing to write one fails nothing.
- The sync writes and names a class before its row file, and both before the state. A removal takes
  the row file first. Opening a class checks the whole class file and never reads the row file.
- The row file's version is to be raised whenever another row is made of the same class, and whenever
  what counts as an acceptable or canonical class changes.
- Not run or timed on a real iPhone or iPad.

### 5. The music: the manual clock

The iOS app has **no music follower**. The room screen learns this from the platform, with no
native call: one pure function, `hasMusicReader(platform)` (`player/mobile/src/room/reader-platform.ts`),
is false on `ios`, so the room builds no follower, never offers Follow and runs the manual clock
from the first frame. Nothing is asked of native code about the music before Follow is pressed
(the #872 pin). As a second line of defence the native intents answer `unavailable` (`follow`, and
`followAccess` as `{granted:false, state:"unavailable"}`), and the room then hides Follow and
shows no sheet. *(As built, #903, 2026-11-26.)* If the owner later clears a follower (decision 15), it gets its own ADR. No Swift
code plays, records or reads audio, and none names Spotify (section 8).

### 6. Keep-awake and the external display

- Keep-awake sets `UIApplication.shared.isIdleTimerDisabled` while a class runs in instructor
  mode, under the same pure rule as Android's `KeepAwakePolicy`, and clears it otherwise and
  when the app leaves the foreground.
- **The external display, as Android has it.** When a display is connected (AirPlay or a cable),
  the app shows on it, in a scene with the role `windowExternalDisplayNonInteractive`, a second
  web view that loads only a bundled page, under a Swift twin of Android's `ExternalDisplayPolicy`
  (issue #738) and the lockdown of section 2. That web view has **no bridge** and receives **no
  data**: no class, no token, no rider's reading, in either mode. It never mirrors the phone's
  screen. So, as on Android, the display shows the idle stage while a class runs on the phone.
  Showing the open class there needs a bridge to that web view and is a later decision, as ADR
  0011 left it.

### 7. Bluetooth waits for the sensor decision

Sensors would be read through our own plugin with CoreBluetooth: connect, read, and
`setNotifyValue(true)`. On iOS that call switches notifications on by itself, so the plugin makes
**no write at all**: no `writeValue` on any characteristic or descriptor (rule 2). Like the
Android app's native sensors, it is built only once the owner decides the PL9 sensor guard
proposals (docs/owner.md); until then the app declares no Bluetooth usage key.

### 8. The rule guards cover `player/mobile/ios/`

The checks of ADR 0011 section 8 are extended to all Swift and Objective-C under
`player/mobile/ios/` in the first pull request that adds code there.
- **Imports are an allowlist per file**: `Foundation`, `UIKit`, `WebKit`, `LocalAuthentication`,
  `Security` and `Capacitor`, and for each file only those it needs. Any other import fails, so
  `AVFoundation`, `MediaPlayer`, `AudioToolbox`, `Network`, `Speech`, `CoreBluetooth` (until PL9)
  and any Spotify SDK are out without being listed.
- **Names banned besides the import list**, because some come in through `Foundation` or `UIKit`:
  `AVAudioPlayer`, `AVPlayer`, `AVPlayerLayer`, `AVQueuePlayer`, `AVAudioEngine`,
  `AVAudioRecorder`, `AudioQueue`, `AVCaptureSession`, `AVCaptureDevice`,
  `UIImagePickerController`, `SFSpeechRecognizer`, `MPMusicPlayerController`, `SpotifyiOS`,
  `spotify:` links (rules 3 and 12); `URLSession`, `URLSessionWebSocketTask`, `NWConnection`,
  `CFStream`, `Data(contentsOf:` and `String(contentsOf:` (network, except in the
  two files section 4 names). *(As built, #1143.)* In `BackendTransport.swift` alone the check for
  `URLSession` lets through the words `URLSession`, `URLSessionConfiguration`,
  `URLSessionDataDelegate`, `URLSessionDataTask` and `URLSessionTask`; every other
  `URLSession...` type and every other check stays in full in that file, and every other Swift
  file, tests included, keeps the full ban. *(As built, #1144.)* In `RiderSocket.swift` alone it
  lets through `URLSession`, `URLSessionConfiguration`, `URLSessionTask`,
  `URLSessionWebSocketDelegate` and `URLSessionWebSocketTask`, and the one line that sends a frame on
  its task. Each of the two files is also pinned by its own guards (`ios-transport.test.ts`,
  `ios-socket.test.ts`), and the shell alone makes the transports, for the build's own origin;
  `writeValue` (rule 2); and a `WKWebView(` created anywhere but the one factory that applies
  section 2. The Info.plist and
entitlement allowlists of section 2 are guards too. These are only additions; no existing check is
loosened. The Podfile or Swift package list is an allowlist: only Capacitor's own iOS packages.

### 9. Building, testing and signing

- Lane: **player**, under `player/mobile/ios/`. The CI job is an infra pull request.
- CI builds on a pinned macOS runner and Xcode, for the iOS simulator with code signing off
  (`CODE_SIGNING_ALLOWED=NO`), and runs the Swift unit tests (XCTest) on a pinned simulator. The
  job runs only when `player/mobile/` or the code it bundles changes, because macOS minutes cost
  more. No test touches the network, a device or a real account.
- **No signing in CI until decision 9.** There is no Apple Developer membership, so CI makes no
  signed build and Releases carry no iOS build. Agents never hold Apple credentials.
- **The owner's Mac.** The owner opens `player/mobile/ios/` in Xcode on an Apple silicon Mac and
  runs it there under their own Apple ID; a runbook (`docs/runbooks/ios-on-the-mac.md`) gives the
  steps. What runs on a Mac without the membership, and what an iPhone app can do there (external
  displays, Bluetooth), is not verified (plan section 14) and is checked on that run.

## Alternatives

- **A separate native iOS app in SwiftUI.** Rejected: two code bases for the room screen, and the
  rule guards and screens would be duplicated.
- **A follower on iOS now, through Spotify's iOS SDK.** Not decided by agents: it is open with the
  owner (decision 15), and the SDK is banned by rule 3's guard today.
- **Backend calls through the web view on iOS.** Rejected, as in ADR 0011: the token would enter
  JavaScript and `connect-src` would have to open.
- **Waiting for the membership before starting.** Rejected: everything but signing and devices
  can be built and tested in CI now (AGENTS.md section 1, agents never wait for the owner).

## Consequences

- The iOS app is built in this order, one issue each:
  1. The macOS CI job on the simulator (infra lane; not security-critical; it builds an empty
     target until item 2 lands, then runs its tests).
  2. The iOS project, the guards of section 8 and the allowlists of section 2 (player lane;
     security-critical: the shell's hardening; rule-sensitive).
  3. The mode holder, the bridge lockdown and the screen-lock check in Swift (player;
     security-critical).
  4. The Keychain store, the first-launch wipe and pairing, with the transport faked (player;
     security-critical).
  5. Keep-awake and the external display (player; security-critical and rule-sensitive: the
     display's web view and what it may receive).
  6. Rider mode in Swift, with its traffic faked (player; security-critical and rule-sensitive: it
     holds the rider token and carries rider data, rules 13 to 15).
  7. The room screen offers no Follow where the reader is `unavailable`, if it does not already
     (screens lane; a user sees it, so it needs a design review).
  8. The runbook for the owner's Mac (docs).
  The backend transport, the rider socket and Bluetooth follow the owner's decisions.
- The guards grow by a Swift section; nothing in them is loosened.
- macOS CI minutes are spent only on changes to the app.
- Until decision 9, nobody but the owner can run the iOS app, and only from Xcode.
