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

The iOS build has no backend yet (ADR 0016 section 4): the origin is nil, the pairing transport and
rider transport are the offline stand-ins (`OfflineTransport`, `OfflineRiderTransport` in
`ShellViewController.swift`), and the phone never becomes paired. The unit tests (#895 to #898)
run on fakes of the screen lock, the Keychain, the transport and the display. They show the logic
is right, not that a device, the backend or Bluetooth works. Each line says where it can run:

- **Simulator**: run it on the iOS simulator from Xcode.
- **Device only**: needs a physical iPhone (or iPad); the simulator cannot show it.
- **Fakes only**: built and tested on fakes; it cannot be rehearsed end to end until a backend
  transport exists, so report "not reachable" rather than a result.

### Ready to rehearse

- [ ] **Simulator and device.** The app starts and shows the start page.
- [ ] **Simulator and device.** The mode switch from the start page. Rider mode opens its page and
  you can leave it with the page's own "Leave" (iOS has no Back button). Asking for instructor
  mode on this unpaired phone opens the native pairing screen, not the instructor page. Say what
  you see, including whether the pairing screen can be closed again.
- [ ] **Device only.** Keep-awake. The rule is in `KeepAwakePolicy.swift`: the screen stays on only
  while the app is in the foreground and either instructor mode shows its class page
  (`/room.html`) or a rider is joined. Both need a paired phone or a joined rider, which the
  offline build cannot reach, so on this build expect the screen to dim and lock as usual in every
  state you can reach. Report whether it does. Do not report keep-awake as passed. The idle-timer
  call is not checked by the simulator.

### Fakes only, not reachable yet

- [ ] **Screen lock (#895).** `DeviceLock.swift` asks for Face ID, Touch ID or the passcode
  (`deviceOwnerAuthentication`) before instructor mode opens. It is asked only for a paired phone,
  so this build cannot reach it. Tested with a fake `ScreenLock` (`ModeControllerTests.swift`).
  The real prompt needs a device with a passcode and a paired phone; the simulator's Face ID can
  be enrolled from the Features menu but still needs the pairing. Report "not reachable".
- [ ] **Pairing and the Keychain (#896).** The Keychain store (`KeychainSecretStore.swift`) runs
  against the real Keychain only on a device or simulator that has stored a token, and the
  pairing transport is offline, so no token is ever stored. Real pairing and sync with the backend
  are not tested by the fake transport. Report "not reachable".
- [ ] **Rider mode traffic (#898).** The join request and live link run on a fake transport
  (`RiderFakes.swift`); the app wires `OfflineRiderTransport`, so every join answers "unreachable".
  Try joining from rider mode and report what the page says. A real join is not tested.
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
- [ ] **Device only, and needs a paired phone.** The full procedure above. With the offline build,
  instructor mode and so a class cannot start; report that, and run the rest once a backend
  transport exists.
- [ ] **Device only.** Disconnect the display and reconnect it. Say what the phone and the display
  show each time.

Whether the simulator can stand in for an external display is **to be checked on the first run**.
It does not replace the device run: AirPlay and a cable behave differently.

### Always

- [ ] Which Xcode, macOS and iOS versions you used, and any message Xcode or the phone showed.
  Leave out Apple IDs and team names.
