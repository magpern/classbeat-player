# Runbook: run the iOS app from Xcode on the Mac

For the owner, on an Apple silicon Mac, from a clean clone. The app is built from Xcode under
your own Apple ID, with no Developer membership (ADR 0016, section 9). CI builds only for the
simulator with signing off; nothing here is signed by an agent or held by CI. No Apple ID, team or
credential is stored in the repository: you sign in to Xcode yourself.

## Needs

- An Apple silicon Mac with macOS.
- Xcode 16.4 (what CI pins; the `ios` job in `.github/workflows/ci.yml` selects
  `/Applications/Xcode_16.4.app`). It ships the iOS 18.5 simulator runtime. Other Xcode versions
  are to be checked on the first run.
- Node 24 (what CI uses; `player/mobile/package.json` asks for 22.18 or later) and npm.
- CocoaPods (`pod`). CI runs `pod install` with the runner's own CocoaPods.

The project does not use the Capacitor CLI. There is no `npx cap sync ios`: the build script
writes the pages straight into the iOS project.

## Steps

```bash
cd player/mobile
npm ci
npm run build            # writes ios/App/App/public/ (and the Android assets)
cd ios/App
pod install              # only Capacitor's own pods, from node_modules
open App.xcworkspace     # the workspace, not App.xcodeproj
```

In Xcode:

1. Pick a simulator in the toolbar. CI uses iPhone 16 on iOS 18.5.
2. Choose the `App` scheme and press Run.
3. Run the build again after any change under `player/mobile/src/`: repeat `npm run build`, then
   Run.

To check the build the way CI does, after an `xcodebuild` run with `IOS_DERIVED_DATA` set to its
derived-data folder, run `npm run ios:verify` in `player/mobile`. It reads the built app's
plists and entitlements and the project against the allowlists, and fails on any finding. The
first run on your Mac may need adjusting; to be checked on the first run.

## Where the CI screenshots are

The `ios` job runs the tests with `-resultBundlePath` and keeps every XCTest attachment named
`ios-<screen>-<state>` as one PNG each, in the workflow artifact `ios-screenshots` (14 days), on the
run's summary page. `scripts/export-xcresult-screenshots.sh` does the export with
`xcrun xcresulttool`; it also runs after a failed test run and never fails the job itself. A run
with no such attachments uploads nothing.

## Pointing a debug build at a backend

As committed, the app has no backend address: `backendOrigin` in
`player/mobile/ios/App/App/Policy/BackendSetting.swift` is empty, and the app says the server could
not be reached. To rehearse pairing, edit that one string on your Mac and **do not commit it**
(a guard accepts only an empty or an HTTPS address in the repository). Keep the change out of a
commit, for example by leaving the file out of `git add`.

- A server with a trusted certificate: `"https://<host>"`, with no path.
- A server on this Mac: `"http://localhost:<port>"`, in a debug build only. The debug plist allows
  plain HTTP to `localhost` and nothing else, so `127.0.0.1` or the Mac's name may be refused. A
  release build takes HTTPS only.

**An app for others to use** gets the same address as the desktop and Android apps of a release: the value of the
repository variable `PLAYER_BACKEND_ORIGIN` ([player-release.md](player-release.md), section 4c). No workflow
builds the iPhone app, so nothing writes the address for you: put it into the same string before the archive
is made, and do not commit it. With another address the phone pairs with another server.

Then run the app again from Xcode. Which backend to use, and starting it, is outside this file.
Whether this works on your Mac is **to be checked on the first run**.

## Your own iPhone, free personal team

Select your iPhone as the run destination, sign in to Xcode with your own Apple ID under Settings,
Accounts, and pick your personal team for the `App` target's Signing. Keep that change on your
Mac and do not commit it. Everything about this is **to be checked on the first run**, including:

- whether the project's bundle identifier and entitlements are accepted by a free personal team;
- how long an install stays valid and what has to be repeated;
- whether Developer Mode and trusting the developer on the phone are needed, and where;
- which of the app's features work under a free team.

Do not rely on any of this until you have reported what you saw.

## What to check and report back

Nothing below has been rehearsed yet. This file lists what to try; it records no result. Send
what you saw back for each line (works, does not work, or not tried) and leave out Apple IDs and
team names. Results go to the owner's notes and the pull request or issue you report in, never into
this checklist.

With no address set (the state as committed) the pairing transport is the offline stand-in
(`OfflineTransport` in `ShellViewController.swift`) and the phone never becomes paired. With an
address set as above (ADR 0016 section 4, #1143 and #1144), pairing and rider mode run through the
real transports, and the account's classes sync (#1133); with none, rider mode is offline too
(`OfflineRiderTransport`). The unit tests (#895 to #898, #1133, #1143, #1144) run on fakes of the screen lock, the Keychain, the
network and the display. They show the logic is right, not that a device, a backend or Bluetooth
works; nothing in this file has been tried on a device or against a real backend. Each line says
where it can run:

- **Simulator**: run it on the iOS simulator from Xcode.
- **Device only**: needs a physical iPhone (or iPad); the simulator cannot show it.
- **Fakes only**: built and tested on fakes only; it has no real path yet, so report "not
  reachable" rather than a result.

### Ready to rehearse

- [ ] **Simulator and device.** The app starts and shows the start page.
- [ ] **Simulator and device.** The mode switch from the start page. Rider mode opens its page and
  you can leave it with the page's own "Leave" (iOS has no Back button). Asking for instructor
  mode on this unpaired phone opens the native pairing screen, not the instructor page. Say what
  you see, including whether the pairing screen can be closed again.
- [ ] **Device only.** Keep-awake. The rule is in `KeepAwakePolicy.swift`: the screen stays on only
  while the app is in the foreground and either instructor mode shows its class page
  (`/room.html`) or a rider is joined. Instructor mode needs a paired phone, and a joined rider needs a
  live session to join, both with a backend address set as above. So expect the screen to dim and lock
  as usual in every state you can reach without them. Report whether it does. Do not report keep-awake
  as passed unless you reached one of the two states. The idle-timer call is not checked by the
  simulator.

### Needs a backend address set as above

- [ ] **Pairing (#896, #1143).** Start pairing from the pairing screen and say what each screen
  shows. Tests cover it against a fake backend only. Report which step you reached.
- [ ] **The Keychain (#896).** After a pairing, check that the phone stays paired when the app is
  closed and opened again, and that unpairing returns it to unpaired. The CI simulator has no
  Keychain entitlement, so the real Keychain has not run in any test. Say whether it stored and
  removed the token.
- [ ] **Screen lock (#895).** `DeviceLock.swift` asks for Face ID, Touch ID or the passcode
  (`deviceOwnerAuthentication`) before instructor mode opens on a paired phone. Tested with a fake
  `ScreenLock` (`ModeControllerTests.swift`). Report whether the real prompt appears every time
  instructor mode is asked for. It needs a device with a passcode; the simulator's Face ID can be
  enrolled from the Features menu.
- [ ] **A server with a self-signed certificate must be refused.** Point a build at an HTTPS server
  whose certificate the phone does not trust (self-signed) and try to pair. The app must not pair
  and must show the plate for a server that could not be reached. If it pairs, stop and report it
  at once. No test reaches a real TLS server, so this is the only check of it.
- [ ] **Class sync (#1133).** Paired with that backend, publish two classes, open instructor mode and
  open one. Say what the list shows before, during and after the sync. Then unpair, pair with
  another account, and say whether any class of the first account is shown.
- [ ] **Device only. A locked phone (#1133).** With classes saved, lock the phone for a minute, unlock
  it and open the app. Say what the list shows.
- [ ] **Rider mode (#898, #1144).** With a live session running on that backend (started by a paired
  instructor app), join from rider mode with the class code and a nickname, follow the class, then
  leave. Say what the page shows at each step. A join that works also shows that the server received
  the `Origin` header it requires. The unit tests run on a fake backend and a connection in memory
  only.
- [ ] **Close codes (#1144).** While joined, have the instructor remove the rider; join again, then
  have the instructor end the session. Say what the page shows each time. Both are meant to arrive as
  the close code 4403. The server's other two codes for a rider are not reached this way: 4401 is a
  refused or late `hello` (the lost-connection check below, after more than 5 minutes, may give it),
  and 4409 needs a second connection with the same rider token, which the app does not open (a new
  join gets a new token), so report it as not tried. The server may also close with the standard codes
  1008 and 1009; the page does not name them and treats them as a lost connection.
- [ ] **Device only. A lost connection (#1144).** While joined, turn the network off and on, change
  from Wi-Fi to mobile data, lock the screen, and leave the app and come back, once within 5 minutes
  and once after more. Say whether the page reconnects.
- [ ] **A self-signed certificate, rider mode.** With the build of the self-signed check above, try to
  join. The join must not succeed.

### Fakes only, not reachable yet

- [ ] **Bluetooth with a bike or heart-rate sensor.** No iOS Bluetooth code exists in the app and
  the Info.plist has no Bluetooth usage text, so there is nothing to try. Not tested before (plan
  section 14). Report "not built".

### External display (#897, #913)

The display scenes and the web view that shows the room screen are written
(`ExternalDisplay.swift`, `DisplayScene.swift`) and tested on a fake display source and room
surface (`ExternalDisplayTests.swift`). Rehearse with the owner's procedure, which is the owner's
to run: [docs/owner.md, "iOS external display (#913)"](../owner.md#tasks-only-the-owner-can-run).
It covers connecting an AirPlay receiver or a cable display, starting a class in instructor mode,
checking that the room screen is on the external display and the screen stays awake, and then
**disconnecting the display during the class**: the phone shows the "display lost" state and the
class keeps running on the phone. Check that playback continues on the phone after the
disconnect.

- [ ] **Device only.** Connect a display by cable or AirPlay. Before any class, say what appears on
  it: it should be a black window, never the phone's screen. Say what is on the phone too.
- [ ] **Device only, and needs a paired phone.** The full procedure above. Without a paired phone,
  instructor mode and so a class cannot start; report that.
- [ ] **Device only.** Disconnect the display and reconnect it. Say what the phone and the display
  show each time.

Whether the simulator can stand in for an external display is **to be checked on the first run**.
It does not replace the device run: AirPlay and a cable behave differently.

### Always

- [ ] Which Xcode, macOS and iOS versions you used, and any message Xcode or the phone showed.
  Leave out Apple IDs and team names.
