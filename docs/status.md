# Status

Kept by the Orchestrator only (AGENTS.md, section 3). Updated in batches with merges.

GitHub milestones cannot be created from the agents' tools, so each phase is a label (`PL0`, …)
until the owner creates the milestones.

Updated 2026-12-30 (after #1384).

## PL0: repository setup, ADRs and spike harnesses (done on fakes)

All issues are merged: CI (#1, #10, #17, #24, #33), ADRs 0001–0004 (#2, #3, #9, #15, #35),
spike 1 harness (#4), and spike 2 web and Godot variants (#5, #18). What is still open is the
owner's: running both spikes (owner.md). Every CI job now has a timeout (#756, #757), set after
PR #680's `node-packages` job hung for almost three hours. Open: a 90-minute limit for the scene shots (#775, PR #776).

## PL5: music link (done on fakes)

Merged: link core (#38), macOS reader (#43), hardening (#46), Windows reader (#45), Linux reader
(#50), shared reader lifecycle (#59), and the gaps the Verifier found on `main`: Start while
following (#62, #66), Next and Previous say what they do while following (#63, #69), hardening (#70, #72), the holding status text
(#64, #65). The live checks with a real Spotify account are the owner's (owner.md).

## PL1: the class format (done)

Merged: the class format schema and generated types (#23), the reference converter from
classbeat's data shape with example classes (#27), the player API answers in `schema/` (#106, #109).

## PL8: live sessions, first the handlebar companion

ADR 0005 (#166) decides transport, control and the contract; issues #167 to #174 follow its
section 9. Merged: the contract `schema/live/v1` with its rule guards (#167, #176), the live
re-check functions and revocation notices (#168, #175), the companion state and command intake in
the player (#172, #177), live sessions in the backend (#169, #178), the player's live client and
panel (#173, #200; the `WebSocket` exception decided by the owner), the session ender (#203,
#204) and its hardening (#205, #210), the control code as a QR (#201, #206), the quit that waits
for the live `end` (#211, #212) and its hardening (#216, #217), the audit of sessions that end on
expiry outside the sweep (#220, #225), the tighter routing table and string bounds (#221, #223),
the live publisher and listener hardening (#222, #224), the contract tests (#228, #229), the
backend hardening (#227, #230), the body cap in the live contract (#234, #235; #237, #238; #236,
#239; #240, #241) and the live audit writes at shutdown with their tests (#242, #243; #244,
#245), the companion page (#174, #261; network calls in web code allowed by the owner, #252,
#253), sign-in returning to the companion page (#263, #274), also by an email link opened
in a new tab (ADR 0006, #330; backend #331, #332; site #329, #333), the `/me` answer in the contract
(#264, #272) and its backend route (#265, #283) with its account-filter tests (#295, #299;
#304, #305; #321, #322; #336, #338), the backend serving `/control` (#266, #273) and its hardening (#279, #281), the companion
and site specs as built (#269, #275; site sign-in wording and the signed-in mock-up, #341), response headers under a root prefix (#284, #285; #290,
#292; #339, #340, with a stricter private-import guard), the companion fake on the `/control` headers (#278, #286; #324, #327; #335, #337) and wider markup and stylesheet
guards (#267, #276), the companion CI states for paused-following, music not heard and song twice
(#282, #297), the companion spec asserting each state's words, the paused pill, live nudges and
token and zone colours on every border (#303, #306; #310, #311), zone outlines and every drawn side,
ancestor states and decoration colour in the companion, room and site checks (#316, #317; #319, #320), and the sink trap's iframe
realms and attribute-node writes (#293, #302), CSS `src()`, service workers, XHR and XSLT
documents (#307, #309), URL part setters with each value converted once (#312, #313), and a record page code
cannot blind, captured built-ins and navigation sinks (#315, #318), the private-import guard's
must-fail cases (#343, #345), the asset-rule parser, path table and limit plate checks (#344, #346)
and the web job on a change of the backend's control-page table (#347, #348).

**Riders (ADR 0007, done on fakes; Verifier clean on 70e101f and d5e45c4 (music link)):** ADR 0007 (#349), the design
specs for the rider page, the riders panel and the room QR codes (#358), the rider contract and
join route (#355), the rider page served at `/j` (#364), the `rider_state` builder and publish
policy (#363), the join route, rider tokens, lock, new code and remove (#367), the WebSocket rider
role (#370), the rider page (#369) and its address and header hardening (#374), the live client's
rider side with the riders panel and room join codes (#371), and the web job on a change of a page
policy the web tests read (#377). The companion page's CSP is the header policy only (#378).
Hardening from the reviews: the player's one drop per place and held-over drops (#381, #384), the
backend's late drops, close codes and counts (#382, #385; #397, #400), and the rider page's address
guard and the page-policy checks read from the browser (#398, #399). The Verifier ran join, remove, lock,
new code, rider isolation, the QR codes, the page address, the place states and `cancel_code` on
fakes at 70e101f, and the music link (follow, pause, Coasting, "Music not heard", relink) at
d5e45c4, Linux reader only, with no gaps.

**ADR 0005 amendment (2026-11-14, #354):** a controller token that ends frees its place, and the
app cancels a control code it no longer shows. Built: the contract's `controller_left` reason and
`cancel_code` (#368), the backend's reasons, place replay and `cancel_code` (#372), the presenter
freeing the place (#379) and the cancel when one display is left (#380).

**The player as a web app (ADR 0008, done on fakes; Verifier clean on 2221754):** ADR 0008 (#389),
the web job on a change of the shared clock surface (#391, #394), the backend accepting the `play`
return entry (#392, #395; its bound in #400), the `/play` spec (#390, #401), the backend image's web
stage with the shared clock surface (#404, #405), the `/play` page on the manual clock (#393, #403),
and the site's return entries and the "Play on this device" link (#396, #410). Hardening: the
live-session and sign-in notes from the reviews (#407, #409) and the specs as built (#408). The
Verifier ran sign-in and the way back (also from a new tab), the picker and a direct open, a whole
class on the manual clock with its keys, keep-awake and End, no request and no storage during a
class, the page headers, the class details link, the phone, small-landscape, tablet and room
layouts, and rules 1 to 4, 6 and 7, with no gaps. The backend
serves the website and `/play` since #1306, with the site's page headers and addresses.

## PL2: backend and sign-in (done on fakes)

Merged: service skeleton, roles and migrations (#32), email link sign-in and site sessions (#54),
sign-in hardening (#60), ADR 0002 as built (#57, #68 and this update), device pairing (#58, #61),
pairing hardening (#71, #79), pairing in the app (#74, #84; hardening #87, #89), the source API
(#73, #86), the SMTP mailer and operator commands (#83, #90), the player API with class sync
(#92, #96), refused requests counted on every credentialed route and review notes (#98, #101),
backend deploy files with the hourly purge (#95, #97, #99, #100), the body size cap, a budget of
600 document reads a minute, counted oversized publications and the SMTP deadline over DNS and
connect (#103, #104), the player API answers in `schema/` (#106, #109), the class library on the
site (#107, #110), account export and deletion (#108, #112), cursors bound to an account, the
body cap keyed on the route and the class paging index (#115, #127), passkeys (#130, #134) and
their hardening (#136, #145; #146, #147: the sign-in lock never waits, one lock registry; #158,
#160: the account-sessions and passkey-additions locks wait at most 2 s), the
website pages spec (#131, #137), the website shell, sign-in and error pages (#144, #256), sign-in hardening from its review
(#257, #259) and the passkey busy retry (#260, #262), and the other website pages on fakes: the
classes list, class details with "Play on this device" and delete (#418, #419), devices and
pairing (#420), account sessions, passkeys and "Confirm it is you" (#421), linked apps and
connecting an app (#422), and the data page with export and account deletion (#423); the site
spec and mock-ups as built (#428, #434); the follow-ups for export, devices, deletion and the
refused first request (#426, #430), the tighter site guards with a backslash refused in the
connect return address (#425, #436), and on the backend a sign-in ending the session the
browser held, a backslash refused in redirect addresses (#427, #431) and ADR 0002 as built
(#432, #433), the offline and guard follow-ups (#441), the spec touch-ups (#442), and the purge
counts with a new migration (#739, #747; the guard and docstring follow-up #751, #753).

## PL4: screens

Merged: the design system and the plain 2D room screen spec (#22, #31), and its follow-ups (#78,
#91); class sync and the offline cache (#111, #113); the room screen (#77, #85), its spec as
built (#124) and its hardening (#119, #128, which also settles #122); sync hardening (#114, #121);
the presenter window's minimum size (#123, #126); the class list spec (#116, #125) and its data
(#129, #132); the class list screen (#133, #138) and its hardening (#142, #143); the room screen
in its own window (#141, #148) and its follow-ups (#149, #151: the presenter kept clear, File >
Show the room screen, a run-time check that refuses any renderer with loose web preferences);
shell hardening (#152, #154; #155, #156: preloads, spell checker, shell handlers, re-checked on
every navigation; #162, #165: a refusal never throws out of the shell listeners, keep-awake wiring
tested); keep-awake while a class runs (#157, #159). **Done on fakes:** the Verifier ran the PL4 "done when" on
`main` at `e2d7c6c` (#159) and filed no gap issues; #165 merged after it. The lasting-fault plate and the display removal are covered by unit tests
only (memory keychain, one xvfb display).

## PL6: the room scene (web 3D, ADR 0009) (done on fakes)

Merged: the scene direction (#471), a pure scene model (#526), the turn-rate limiter and moments
gate in the web 3D renderer (#536), the render-callback and lint fences (#549, #557, #564), the
text layer and the dark-under-text mask (#563), halved movement, the before-the-start look and the
strict S6 report (#569), the scene-only tokens (#581), the two-hue colour cross and the S6 budget
in the spec (#575), the 2D screen under the strict S6 measure in the spec (#584), the linear-light
renderer and the two-hue cross (#586), the house-look beam floor S5b in the spec (#588), and the
flash budget, its scheduler and the strict S6 gate on the canvas (#590).

Since then: the flash budget's tokens (#594, #596), the house-look beam floor S5b and its CI
check (#589, #599), the text layer on the scheduler and the whole-frame S6 gate (#591, #602), the
plain 2D screen under the strict measure (#583, #601), one mark ledger for the room window (#609),
the control band and join sheet under the strict measure (#585, #600), the room specs as built
(#607, #610, #621), steady light and sweeps as two kinds in the budget (#611, #615), beam aims held
2 s after an unforeseen cause (#617, #619), the haze and wall slowed to the steady-light cap (#616,
#620) and the 1 s cap on how far ahead an action joins a fixed frame (#608, #623).

**Rule gap (S6), since closed:** the sweep and sway windows (#618) did not yet fit the strict whole-frame
gate in every case. The revised sweep and sway spec is merged (#635: a turning beam moves in black,
near-miss turns join one dark span, zone 7 beams dimmed by a brightness scalar instead of widened).

Also merged: the player's state-rate test made deterministic (#624, #626), the 4.15 s sweep
windows with a burst's decay counted in the shared budget and gated (#618, #622), which closes the
known S6 gap above and #592, and scene.md as built after #592 (#671).

Also merged: the scene mounted in the room window, with the plain 2D fallback and reduced motion
(#677, #680).

Also merged: stepping the quality level down on a low frame rate, with the frame-rate log (#678,
#740), and the plain level after a sustained low frame rate (#717, #780).

The Verifier ran PL6 on `main` at 99a4d16 and found five gaps, all merged since: the link marker
drawn per state in the text layer, following the plain screen (#822, #830; scene.md #825), the
plain screen's `.cue` rules kept off the scene's cue at 5:4 (#823, #828), an e2e test of the real
scene in the room window and its step down to the plain screen (#824, #826), the plain screen's
text colours kept off the scene's link, labels and segment name (#829, #831), and a guard for the
scene text's places and colours on the room page (#827, #832).

**Done on fakes:** the Verifier ran PL6 again on `main` at 28e592f and filed no gap issues. Not
measurable on fakes: S9's frame rate on a studio-class computer (software GL gives about 19 fps);
that is the owner's spike 2 run ([owner.md](owner.md)). No real GPU, display removal or music
link was used.

## PL12: installed phone and tablet apps (Android and iOS done on fakes)

Merged: the plan (#551), ADR 0011 (Capacitor, #553), spike 3 (an Android media-session follower
and frame-rate logger, #555) with its CI build (#560) and guard hardening (#561, #566, #568,
#573). The owner decided on 2026-11-15 that the app has two modes, instructor and rider
(ADR 0011 section 1, amended), and on 2026-11-24 that the app is built without waiting for the
spike 3 run (#634). Since then: the app's own screens in the spec (#628, #636, #639, #640,
#641), the locked-down Capacitor shell with its rule guards (#627, #637) and the CI debug APK with
the mobile tests (#629, #642).

Then: the mode holder (#630, #643), pairing with the Keystore token store and its plates (#631,
#651; spec as built #652, #655; the status row on wide screens #657, #658) and the music follower
behind a neutral reader (#632, #656). The app's backend calls and its Spotify reader wait for the
owner (#649, #653, [owner.md](owner.md)); the owner approved both on 2026-11-26, and both issues
are closed.

Since then: rider mode on a stand-in transport (#633, #666), hardening batch 1 (#670) and a
second mode question refused so the unpair call is always answered (#675). The owner decided on
2026-11-24 that iPhone riders use the installed app and that the iOS build starts once the
Android app is finished (#684).
On 2026-11-29 the owner decided that, until a rider build of the app reads sensors, the iPhone
rider page says sensor readings are not available and does not point to the app (#997): the page
(#998), the plan and ADR 0012 (#1007, #1011) and the sensors spec (#1009).

Also merged: keeping the screen on during a class (#737) and the room screen on an external
display as the presenter view (#738, #748).

Also merged: a test of ModeController's keep-screen-on wiring (#749, #761) and a limit on how
often a crashed external display is shown again (#752, #755).

Also merged: the rider line on the external display's idle stage (#787 spec, #790; its policy test
hardened in #807). Waiting for the owner: the signing key and native Bluetooth sensors (the PL9
guard decision). The iOS app starts after Android (#684).

Also merged: the app's room screen plays the class opened from the list on the manual clock (#871,
#880), checked by a class reader the phone pages run without `unsafe-eval` (#874, #879); the
external display keeps its idle stage while a class runs on the phone (specs and ADR 0011 as built,
#881, #882); and following the music on the app's room screen, with the Follow key, the access
sheet and play, pause and next sent to the music app only on the instructor's press (#872, #883).
CI keeps the app's screenshots (#875, #878). Then: hardening of following on the phone (#884,
#888) and a band press routed on the music's current state on the desktop (#885, #887). In
progress: pinning Start after a lock and stopping following on lost access on the desktop (#889).

Verifier at 27316e5 (Android): the web bundle (121 tests) and the debug APK build, the 268 JVM
tests pass, and the APK is signed with the debug key. Every built item is met on fakes, with no
gaps. Waiting for the owner: the release signing secrets, the Spotify follower's live run (spike
3), the Android 13 restricted-settings wording and native Bluetooth (the PL9 guard decision). Not
checked on a device or emulator. Android is done on fakes; the iOS app is next (#684).

Verifier at 28e592f: the debug and release APKs build, the manifest check passes, and the 57 web
and 238 JVM tests per variant pass. Every built item is met on fakes. One gap: the follower asked
for notification access before checking the reader (#836, fixed in #837). Not checked on a device
or emulator: that waits for the owner's hardware.

iOS (ADR 0016, on the manual clock; owner, 2026-11-26: it reads no music app): the CI simulator
job (#902), no Follow key where a platform has no music reader (#903, #904, #906), the locked iOS
shell with its guards (#905), the runbook for running it from Xcode (#907), the mode holder with
intents split by mode and the screen-lock check (#908), pairing with a Keychain-held device token
(#914) and keeping the screen on with the room screen on an external display (#897, #913). Spec:
the iOS pairing screen (#924, #930). Since then: the pairing screen (#925, #938), its hardening
(#926, #950; specs as built #953), rider mode with its traffic faked (#898, #957) and the Swedebeat
option shown as unavailable in the iOS build (#932, #961; spec #960, as built #966, #969). Rider
mode on iOS has no sensors and no Bluetooth permission text (ADR 0016 section 7): native sensors on
iOS wait for the owner's PL9 guard decision, as on Android ([owner.md](owner.md)).

Verifier at ce6f47a (iOS): the web bundle builds, the 172 mobile tests pass (the iOS guards, the
Swedebeat dimming and the shots among them), mutated rule guards fail as they should, and the CI
`ios` job (simulator build and XCTest) is green on main at 08af75e. Every built item is met on
fakes; the one gap was this record (#971). Not checked on a Mac, iPhone or iPad: that waits for the
owner (signing, the Apple Developer membership, the PL9 sensor decision). iOS is
done on fakes.
Since then: the iOS screenshots are cleared before each export and CI fails on stale ones (#1004,
#1005), and the site test notes a missing XSLTProcessor as absent (#1002, #1003).
Android pairing code page to its spec (#1014, #1015; spec #1017, #1018), its polish and an explicit
first focus on Cancel (#1020, #1022), and CI failing when the Android pairing shots are missing
(#1016, #1019; #1021). Follow-ups, all merged: the iOS probe label capped at two lines (#1023,
#1028), the room-scene e2e holding the clock until the first frame (#1024, #1029), an end-to-end
test of local music playback in the desktop app (#1025, #1032) and the room-scene e2e asserting
the scene's kill reason (#1030, #1031; the `setQuality` throw on Plain is reached only when the
"too slow" kill is removed, so it is not a defect). A second hardening wave, all merged: the
desktop e2e tests tightened (#1035, #1043; it found that keep-awake is taken again after the
presenter closes and released only at quit, harmless while the app quits with its last window,
#1045), backend lock and notice tests (#1036, #1042; signing out everywhere now notifies only when
a session ended), the live-schema guard pinning a duplicate ack's null reason (#1037, #1040; the
rest was already on main), the website resending once after a busy answer on link completion and
passkey addition as well as passkey sign-in (#1038, #1044), and the release workflow's
permissions and checks pinned (#1039, #1041). Keep-awake is now released when the presenter
closes (#1045, #1046). A third hardening wave, all merged: the web resend comment, a blank line
and the clipped email placeholder (#1049, #1054), the TS and Python live-shape checks agreeing on a
wrongly typed `anyOf`, `properties` or `$defs` (#1050, #1053), a test that signing out everywhere
with only the caller's session sends one notice (#1051, #1056), and the release workflow's
permissions allowlisted per job with `releases.json` read at one `main` sha (#1052, #1055). A
fourth hardening wave, all merged: the Windows class-clock-against-audio flake fixed at its cause,
the clock now checked between two audio reads (#1062, #1066); the sign-in mock-ups' placeholder
(#1063, #1067); the typed email (#1060, #1068) and the deletion confirm text (#1071, #1072) shown
in full at 390 px and 200 % text, both now in the S6 check; `refuseLoose`'s unreachable `try`
merged and tested (#1069, #1070); a list-valued root `$defs` tested in both live-shape checks
(#1061, #1064); and the release site update in its own job, so a site failure no longer leaves the
APK unattached, with job names read past a trailing comment (#1059, #1065). A fifth hardening
wave, all merged: the Windows local-music e2e timeouts fixed at their cause, a cancelled stream no
longer reported as a file fault in the local-music path (#1083, #1084) or the mix path (#1085,
#1086); the `refuse-loose.ts` header comment and the e2e locals that shadowed the node:test hooks
(#1075, #1079); the confirm field's bleed in `account.css` derived from the panel's padding
(#1076, #1081); the live-shape list-case labels worded alike in the TS and Python suites (#1077,
#1080); and the macOS shell checks counting open-page calls and seeing an aliased holder (#1078,
#1082). A sixth
hardening wave, all merged: the live-shape list cases asserting the named message (#1090, #1093);
the shell guard catching a dynamic import or re-export (#1089, #1095); the mix and local stream
cancel cases pinned (#1088, #1094); a local report (#1101, #1102) and a mix report (#1103, #1106)
that waited for a busy shell aged by that wait, mix reports by their `sentAt`; hanging unit tests
(#1098, #1099) and end-to-end tests (#1100, #1107) force-exited; the Android dependencies cached so
a Maven Central 429 no longer fails CI (#1096, #1097); the scene-shots waits bounded by a progress
watchdog, a step limit of 100 minutes and a job limit of 120 (#1104, #1105); and wording slips in
the release workflow comments (#1091, #1092); a pause while the first `play()` was pending no
longer counts as a failed file, so a local or mix class no longer falls back to silence (#1108,
#1109), and only the latest `play()` rejection counts (#1112, #1114); the Windows Start check
shown to be fast, the delay coming from a saturated GPU process, with a paused class pinned to
retry a busy check (#1113, #1115); and the local-music e2e waiting only on an emptying after Start
(#1116, #1117); and the Windows e2e app rendering no WebGL unless a test asks for the scene
(#1118, #1119).

**Incomplete lists and one account's data (2026-12-22).** Merged: the README and the iOS rehearsal
checklist brought up to date (#1123, #1127; #1122, #1128); the spec for a class that could not be
loaded (#1126, #1129); the Android list (#1124, #1131) and the desktop list (#1125, #1130) that say
so, with the older-copy cue kept across a restart; and the Android class cache bound to the paired
account (#1132, #1131). The owner approved the iOS app's backend calls on
2026-12-22.

**One account's data, and the iOS app's connections (2026-12-23).** Merged: a stable account id in
place of the email, which ADR 0010 keeps for display only (contract #1134, backend #1135, desktop
#1136, #1155, Android #1137, #1156); a sync still running when a phone is paired again (#1138,
#1140); the earlier account's stored state and open class on the desktop, with every recursive
delete in the main process going through one checked function (#1139, #1162); empty class list
words for each state (spec #1157, #1159; desktop and Android #1158, #1168); the iOS transport and
pairing (#1143, #1146), its rider socket (#1144, #1170), its class sync (#1133, #1175) and stricter
iOS guards (#1152, #1161); as-built docs (#1153, #1154; #1172, #1173); and the spec for phones that
could not read their classes (#1178, #1180). With no backend address, as committed, the iOS app
still pairs nothing. Nothing of this has run on a device or against a real backend.

Also merged since: rider mode's live connection on Android, on a small WebSocket client of our own
(#1171, #1192), used only by a build with an HTTPS backend address; an interrupted wipe, damaged class files and a class over the size limit on the
phones (#1184, #1177, #1191); damaged, unreadable and unsaved classes on the desktop (#1193, #1181,
#1198), with the spec (#1195, #1196); the phones' words when classes could not be read or shown, a
sync when the app comes back to the front, and one unanswered class that no longer holds up the others
(#1179, #1197, #1201); a class file on the desktop that is gone or not the one the app holds (#1200,
#1208); a list that stays still during a sync, on the desktop and both phones, with rows for classes that
need a newer version (#1216, #1213, #1219, #1209, #1220, #1221; as built #1222, #1223); a class file
deleted or swapped while the desktop app was closed (#1214, #1224); on iOS, the class list read off the
main thread and flushed to disk (#1185, #1212) and a slow-server test that no longer depends on time
(#1183, #1211); and the spec for leaving a class (#1207) with the shared rider pages' part (#1225).

**The phone apps, later on 2026-12-23.** Merged: a rider can leave a class on both phones (#1199,
#1225, #1226, #1230, spec #1236), with presses beside the key, held keys and cancelled fingers handled
(#1232, #1252); the sensor sheet speaks of the app, not of a browser (#1249, #1252); Android reads the
classes off the main thread (#1231), an unpairing that was cut short is finished at a later start on
iOS too (#1240, #1243), and later class lists are faster on both phones (#1215, #1245); an iPhone
started before its first unlock keeps its pairing (#1244, #1248) and its mark of a mode switch
(#1254); a start after instructor mode drops the web storage before a page opens, on both phones
(#1256); iOS tests that open pages through a fake (#1165, #1238); wider Android source guards (#1241,
#1257, #1258); the iPhone's switching screen as its specification has it, with pictures from CI
(#1259, #1261); and the ADRs and specs as built (#1228, #1262). On the browser's rider page, the focus
stays when a sensor changes state, and a press does what its key said when it began (#1251, #1255).

None of this has run on a real phone or against a real backend; what to try is in owner.md.

**Text size, turning and the system bars (2026-12-23 and 24).** Merged: the native screens of both
phones follow the system's text size (#1263, #1269), and the pairing code keeps a limit of its own
(#1271, #1273); Android's screens follow a turn of the phone and keep clear of the bars and the notch
(#1270, #1278); a long e-mail address is kept whole (#1274, #1277); the status bar is light on the
iPhone in light appearance too (#1279, #1281), and the iPhone's web pages stay clear of it, of the notch
and of the home indicator (#1287, #1290); small points from earlier reviews (#1260, #1267, #1268,
#1272). The rider page, the room and the companion page fit their text again when the text size changes
(#1275, #1276, #1280, #1282). The browser's press guard forgets finished touches when a `click` names no
pointer (#1264, #1266); in such a browser one tap may do nothing in a rare case, which is accepted.

**The companion page with a screen reader (2026-12-23 and 24).** Merged: a part that is drawn again keeps
its place in the reading order (#1283, #1284), and each status is announced once (#1286, #1289), and
the changes of the class are said too (#1291, #1292).

**A Verifier run on `main` at 863b277 (2026-12-24)** built the player and ran it on fakes. It found gaps,
all closed since: the deploy files passed no settings for signing in with classbeat, so nobody could sign
in on a deployed server (#1297, #1301), with a check of those settings before a deploy (#1305, #1317);
nothing in the deployment served the website (#1298, #1306); rules 9, 10 and 12 had no rule guard in most
of the web and player code (#1299; web #1304, player #1326); and the packaged desktop app named itself
after its framework and did not know that it was packaged (#1300, #1303). A new run on today's `main`
comes next.

**The desktop app as a package (2026-12-24).** Merged: a release knows its own version, and a
pre-release follows the user's setting (ADR 0014; #1309, #1312); the app opens its pages from any install folder
(#1310, #1320); and it is hardened with the framework's build settings, restarting itself once on Linux when a
variable it does not list is set (#1308, #1313). A released app, Android's too,
knows its server's address (#1335, #1336; #1339, #1342). Its pages come from a scheme of its
own, by a fixed list, and no page is a file any more (#1329, #1353; tests #1354, #1355). Three rare messages
are said too (#1346, #1351).

**The website and the spoken messages (2026-12-24).** Merged: the site greets a first visitor as one (#1314,
#1316); the browser keeps none of the site's pages, so Back shows no list from before a sign-out (#1318, #1327,
#1323), and a page added later is not kept either unless it says so (#1328, #1330); the companion page says a
change of the class, its last pages and that Try again tries (#1291, #1292; #1302, #1307); the rider page, the
website, `/play`, the desktop app and the phone apps say each event once (#1295, #1319, #1341); every answer
of the backend states nosniff (#1331, #1333); and on the companion page "Sending…" fits on the keys, and the page
waits until it knows who is signed in (#1311, #1337). The
class view holds together at 200 % text (#1340, #1350), and its keys never move with the words above them at any
text size (#1352, #1358), with the small text details after it (#1359, #1360).

**Verified on fakes:** the Verifier ran the whole product on `main` at `d66266a4` (2026-12-24): the server by its
runbook behind a proxy, the packaged Linux app, a live session with a class view, a rider and two companions, and what
is said. It filed three gaps: the runbook did not say that the proxy must pass the live connection on (#1361), the
phone named the second song before the start (#1362), and the rider page at large text (#1363). The Android build was
not possible on that machine; CI builds it. All three are closed (#1365, #1364, #1368).

**Large text and the sensors on the rider page (2026-12-24 to 30).** Merged after #1368: a sensor's plate keeps
clear of the rows under it (#1369, #1372), the join page without a code shows the whole typed code (#1375, #1379),
the sensors sheet is whole with the phone on its side (#1371, #1380), the phone app's own pages hold together at
large text (#1370, #1373), and a press there counts when something above the key goes away (#1374, #1381).
The line about a silent strap keeps clear of the next rows (#1376, #1384). Open: small points on the FTP hint and the
gauge (#1385).

**The server's log (2026-12-24).** Merged: the log rule covers the live connection, and the mail settings say what
holds (#1366, #1367).

**What a source publishes (2026-12-24).** Merged: a class key has no control characters (#1315, #1321, #1322),
and every JSON text from outside is read by one careful reader (#1324, #1325).

**The iPhone's native screens after a turn (2026-12-24).** They take the layout of the new shape (#1294, #1296).

**Fonts and varying screenshots (2026-12-23).** Merged: the class list waits for its fonts, one
second at most, before it paints; this was why screenshots varied (#1160, #1174); the companion and
rider pages fit their text again when the fonts are ready (#1176, #1186). The web pages
load their fonts first (#1188, #1203). A fallback font shown at once does not fit the layouts (#1186 design
review).

## ADR 0017: the instructor's own local music files, done on fakes

The owner decided on 2026-11-26 that the player is not associated with any other cycling product
(#909, #910, #912, #916, #923, #928) and that a class's music may also be the instructor's own
local files (ADR 0017, #915). Merged: a class whose music source this player does not know is
listed as needing a newer player (#917, #927), with its spec (#933, #939); the spec for the
music files state (#919, #929); class format 1.4 with source `local` (#934); the file index and
folder picking (#943); local playback (#945, hardened in #949); an unknown format major listed as
needing a newer player (#948); the music files state on screen (#951, followed up in #959, #968
and #970). The Verifier ran the work on fakes at 0ff3133 and found three screenshot gaps, closed
by #976, #977 and #978.

## PL9: sensors (ADR 0012), done on fakes

Merged: ADR 0012 (#660), the sensor core with parsers for heart rate, cycling and fitness-machine
data (#665), the sensor spec (#667) and its as-built batch (#679), the rider page reading the
rider's own sensor (#681) and its hardening (#704, #706, #712), the instructor's sensor panel on a
stand-in source (#674), a scan of every built player bundle for Bluetooth code (#696), and Bluefy
dropped (#684, #687).

**Done on fakes:** the Verifier ran PL9 on `main` at `e9c112f` (2026-11-25) and filed no gap
issues. The plan has no written "done when" for PL9, so the PL9 row and ADR 0012 section 6 served.
Every rule guard (no equipment control in the player or web, no Bluetooth in the player bundle,
no equipment word or rider-bound data in live messages) failed under one mutation each. Waiting
for the owner: reading sensors on the computer, riders' readings sent to the instructor, and real
bikes and phones ([owner.md](owner.md)). Not filed: no Electron e2e test drives the instructor's
sensor panel; the shots harness covers it.

## PL11: Swedebeat playback (ADR 0013), done on fakes

Merged: ADR 0013 (#683) with the owner's questions (#694), `music.swedebeat_mix` in class format
1.3 (#695, #701), the Connect Swedebeat and mix-state spec (#699), the mix source interface, guards
and mode policy (#700), sign-in and sign-out on the class list (#708) and its hardening (#723,
#728, #727), the encrypted mix cache (#710, #716), mix playback in the room window (#718), the
ending mark and its flushes (#731, #734), and the as-built records (#714, #721, #726, #732, #736).

**Done on fakes:** the Verifier ran PL11 on `main` at `e9c112f` (2026-11-25) and filed no gap
issues, against ADR 0013 and swedebeat.md (the plan has no written "done when" for PL11). It
covered play while downloading, no plaintext in the cache, the class clock matching the audio,
the fall-back to the manual clock with a reason, and the `cbp-mix:` hardening. Revoked tokens,
mid-class fall-back, cached play offline and the paired class list's mix states are covered by
unit tests only. Waiting for the owner: Swedebeat's agreement and the real source client (plan
decision 11, ADR 0013 section 7).

## PL7: release (done on fakes)

Merged: the desktop release workflow with unsigned builds (#760, #779; hardened with its test in
CI, #784), the release runbook (#763, #795), ADR 0014 on the player's updater (#762, #792: tell
only while builds are unsigned, nothing during a class, a start marker for rollback; amended as
built in this batch), the download page spec (#789) and the update notice spec (#796, #801), the
pure update module (#797, #799), the download page (#764, #791), the update checker, its settings
and notice (#798, #808; spec as built #812), the site's `releases.json` from the release workflow
(#793, #814), the backend's `/download` with the page's files and fonts from a fixed list (#794,
#813), the updater's guard gaps (#810, #815) and the "No check has run yet" wording (#811, #816).

The Verifier ran PL7's "done when" on `main` at c3e698c and found one gap, ADR 0014 still
marked Proposed (#819, #820). Not run on fakes: packaging with
`scripts/package-desktop.sh`, which needs the Electron runtime download; the release workflow's
test covers it. Signing, notarisation, the first deploy and the repository setting that lets
the release workflow open its pull request wait for the owner ([owner.md](owner.md)).

## PL3: the classbeat side

Built in the classbeat repository as its milestone "PC — Player connection" (roadmap Amendment
22, ADR 0034 there): sign-in through classbeat, the `player` connection, the converter, the send
and removal jobs and the UI. All seven issues are closed. Registering the real client and
connecting a real player are the owner's.

## PL10: running classes and treadmill reading, done on fakes

Merged: ADR 0015 (#765: the treadmill and foot pod are read, never controlled; the fitness
machine's and the running service's control points stay banned), the running decoders with the
sensor allowlist widened to the Running Speed and Cadence service, the treadmill data
characteristic and foot-pod step cadence (#770, #773), the running-class design in eight screen
specs (#769, #774), the screens (#771, #781; plate numbers as built #800) and the scene's inputs
pinned for running classes (#772, #778).

**Done on fakes:** the Verifier ran PL10 on `main` at `2e5f58d` (2026-11-25) against ADR 0015 and
running-class.md (the plan has no written "done when" for PL10). Its two gaps are closed: the
screens' running fixture was not a valid class (#802, #804; every fixture is now checked against
the schema, #805, #806) and no player test opened a running class (#803, #807). Decided: the rider
page's incline-target slot stays empty, like a missing position, until a contract change adds an
incline field; the live contract has none today. Waiting for the owner: a real treadmill, reading
a treadmill on the instructor's computer and in the app's rider mode, and sending riders' running
readings to the instructor ([owner.md](owner.md)).

## Infra

Merged: the desktop app built and tested on Linux, macOS and Windows, with unsigned packages
(#75, #76); the backend job also runs for changes under `schema/` (#88, #93); the class list
screenshots are uploaded whenever the shot tests exist (#139, #140); the `web` job also runs for
the shared design tokens and the request policy (#268, #271); the backend image ships
`web/dist/control` (#277, #280) and the generated schema models (#287, #288); the dockerignore
check compares the whole file in order (#289, #291; #294, #296; #298, #300; #325, #326); the
backend image ships `web/dist/j` too, with its contents checked (#387, #388); the web spec
checks run in parallel shards (five at first, about 8 minutes instead of 27) and a change to documentation
only runs no tests (#435, #437; follow-ups #438, #439); the scene's screenshot tests run in their own job, only when
the scene can change, so the other Node package tests take about 8 minutes instead of 46 (#644,
#645); and a unit test result that is lost now fails the desktop test run, which had cut the reports
of passing tests short (#1163, #1164).

Also merged: a change to shared code runs the jobs of every package that uses it, and no run on
`main` is cancelled by the next merge (#1166, #1169); a failed download says so, and a short outage
does not fail a job (#1182, #1187); exact tool versions, jobs that follow the scripts they run, and
checksums for the Android libraries, with a [runbook](runbooks/android-dependencies.md) for updates
(#1194, #1202, #1204).

The test runs on `main` failed for 1facabc, 98744eb and 32dc791 on 2026-12-23: the docs-only #1216 changed a mock-up style sheet
that a phone test compares with the app, and docs-only pull requests run no tests. #1221 fixed it; the
question is in owner.md.

Shorter runs since: the jobs a pull request needs are chosen by its own changes, and a changed base
runs CI again (#1210, #1229, #1239). `node-packages` runs in three parts, the slowest about 8.5 minutes
instead of 17 to 22 (#1239), and the scene's screenshots in five, the slowest about 17 minutes instead
of 43 to 73 (#1234, #1237, #1246, #1247, #1250), with tests that a failing part fails the run (#1253). The
scene's pictures are in the artifact `scene-screenshots-pictures`. The desktop test leftovers are
done (#1167, #1235, #1242).

The run on `main` failed for 7df0fb3 on 2026-12-23, with no test failed: Maven Central refused two
libraries that the Android build fetched while it ran, and GitHub did not store the iPhone's pictures.
#1288 fixed the first (#1285): after its download step, the phone app's Android build runs offline, in CI and in
the release. The `android` job of the spike still builds online.

On 2026-12-24 the run on `main` failed for e2b8961: two iPhone tests failed, one with the page
drawn black and one with a wrong page height. The same two failed
once before on a branch, and more than 300 starts in CI did not bring it back. The cause is not known, and it may be a
fault of the app: #1343 stays open, and the next failure keeps a picture and WebKit's log (#1344). No test asks for an
address outside the machine any more, and one that does fails (#1332, #1338), and every browser in a test starts
through a guarded helper (#1345, #1349). The web spec checks run in seven shards since #1378 (#1377), because one of
five came close to its time limit; the slowest takes about 13 of its 20 minutes. A test that compared two separate finger
drags starts from one scroll place now (#1382, #1383). On 2026-12-24 `main` was also red at b2cf3bde: on Windows the package check wrote
to a program file that was still held after a start; it now waits until every process of that start is gone (#1356,
#1357).

## Scene spike

Merged: #30 and its findings (#53).

## Decisions recorded

- ADR 0002 section 9 item 1 (amended in #40): string-built SQL is held by an executor that alone
  owns the driver and runs only registered `Query` objects, with a source guard aimed at
  mistakes. After four `FAIL`s on a source-only guard, the Orchestrator reassessed the design.
- ADR 0002 principle 7 (#57): limits that bound the app's database role are constants in the
  database functions and change by migration in a security-critical pull request.
- Another app playing while following shows "Off the list" (ADR 0001).
- A reader that cannot start six times reports following as unavailable on that computer (#59).

## Later hardening (non-blocking findings)

- Mobile, from #1001 and #1020: on the iOS tablet in landscape the countdown line ends about 14 pt
  from the steps column; the issue that builds the iOS class list must require a native `source`.
- Player e2e, from #1029: the room-scene e2e holds the clock only until the first frame.

- PL7, from the #808, #813 and #814 reviews: the site's routes answer HEAD with 405. From #1082:
  `namesShell` does not see `await import("electron")` or a re-export of `shell`. From #1041: the release bot's pull request is opened
  with `GITHUB_TOKEN`, so it gets no `ci` or `pr-title` run, and still needs a review. From #1065:
  two wording slips in the workflow and test comments ("branch and pull request" twice, "two
  write scope"). `scene-shots` ran for over 50 minutes on #1065 before passing (its limit is 90).
- PL7, older: the #791 fixture names; `readingOf` tolerates extra keys; spec and code shot names
  differ; feed.ts drops tags over 64 characters; the room-worst-pattern mock-ups say "freely";
  a typo in rider-sensor-stages.ts; the #784 guard note; the #795 runbook nits.
- Player: reader findings N3, N4, N6, N7 from #59; presenter layout notes from #38; a test that
  stopping the native scene clears its state (#53); one capitalisation convention for status
  texts (#65 design review).
- Backend: packaging of `schema/`
  (#86); a resync on a format-version change (#96); the inner-document 413 counted as use, and
  one long line (#102 notes). From the #127 review: two accounts' cursor ranges almost never
  overlap, but nothing forbids it (N1); rows created with base 0 before migration 0010 keep it
  and need a re-basing migration (N2); N3 and N4 are in the review comment.
- Docs: the short next row's dropped fields called a choice (#91 reviews); ADR 0002 notes from #94 (the Linux keychain backends, idle link rows, the
  section 6 bullet on one device token per account against one pairing at a time).
- Player: a class answered `unusable` is skipped and the cursor moves past it, so an older cached
  copy stays with nothing marked newer, by design; the class list marks it "not updated" (#113
  N2, #132).
  Positions above 2^53 are refused, which stalls sync rather than corrupting it (#113 N4).
- Player: `sync-model.ts` is at 296 lines, so its next change splits it; `list()` reads and
  hashes every cached file, so the screen calls it only when the sync view changes (#132 review).
- Screens: the zone-word check skips words over 16 letters; the next-row gap check has a 0.5 px
  tolerance (#128 review).
- Player: the class list's lasting-fault panel says "restart the player" and its plate "Restart
  the app"; one word when the panel is next touched (#143 design review). The #143 source test
  of the wiring catches a deleted line, not a semantic change; moving that glue into a unit-tested
  module, and making the drop callback of `registerHandlers` required (#143 review).
- Player, from #1079: a 110-character comment line in `refuse-loose.ts`, and its header does not
  say that a throw from `fatal()` is also swallowed.
- Player e2e, from #1066: the span between the two audio reads must stay uncapped.
- Player, from #1084: the closed-stream guards in `local-response.ts` overlap. From #1086: the
  next-request check in `mix-response.test.ts` uses a fresh `deps()`; no test cancels during a read
  that succeeds; a fault that coincides with a cancel is not reported for that request.
- Screens, from #1068: the `.input` padding rule's comment says "on a phone", but it applies to any
  viewport under 15 em. From #1072: `docs/design/site.md` should say the confirm field's text is
  smaller than body text at 200 % on a phone.
- Screens: the one-display rehearsal room window draws a narrow strip at about 490 px wide; an
  issue if instructors find it unreadable (#151 design review). The presenter spec (PL5) should
  say one line on the fallback where the room window sits behind the presenter.
- Player: pairing keychain notes from #89 (the redundant chmod, the cleanup error, a two-origin
  test).

- Contract, from #1064: the `$ref` list cases do not depend on the `$defs` check. From #1080: the
  list-case tests assert only that some problem is reported, not the named message.
- CI, from #1081: the newest `main` runs lacked the room-screenshot artifacts, so its design review
  compared against an earlier run.
- Player: from the #165 review, the hardening and wiring checks are source regexes; a one-off macOS hang in `room-window-lifecycle`
  test 2 is unexplained; its steps now fail within 10 s naming the step.

- Website: the notes from the #419 to #423 reviews are done (#430, #431, #434, #436). Open: no
  site state opens `/` or `/account`, so the redirect there is outside the history allowlist
  (#436 N1), the offline export and add-passkey buttons (#430 design), and the shared shot names
  (#439 N2), in #441 and #442. From #431: no test that a busy or rate-limited passkey sign-in
  ends nothing (N3).

- PL12 notes: an instrumented test of the Keystore store and a network-security config for the
  debug loopback (#651 N2, N4, both with #649); the cache deleted at once on a removed device,
  against ADR 0002 section 6, to revisit when the room plays from the cache (#651 N3); tests for
  the unpair question flow, the follow bridge's own mode check and the listener switched off at
  start (#651 N7, #656 N3); the expired plate with three classes 25 px over at 360x640 and 18 px at
  640x360 (#651, #658 design reviews); the follow sheet must not offer notification access while
  the reader is the stand-in (#656 N2); the listener guard could also ban `Class.forName` and
  `getMethod` (#656 N1, with #653); a long comment in `reader.ts` (#656 N4).

- Sixth-wave notes: the live-shape pytest ids show as `[]-no-ref` (#1093, cosmetic); the
  shell guard's `names` check trips on any "shell" in source and its `imports` part is subsumed
  (#1095); the cause wording in #1087 rests on a cause #1084 inferred; if the system clock steps
  backward, the retry, poll and re-cue waits in `open-download.ts` and `mix-player.ts` grow by that
  step, and a mix report older than 15 s is dropped even when paused, which is harmless (#1106);
  a warm Android cache restoring on another branch can only be shown after the merge (#1097); the
  scene-shots per-item timings are estimates and the 5 s two-frame settle bound is now a hard
  failure, to be raised rather than made silent if it flakes (#1105); #1107 closed #1100 without a
  `Closes` line; on Windows CI the Start check answers in 3 to 11 ms, and the earlier "about 8 s"
  (9 to 13 s with the test's own waits) came from the GPU process starving the main process
  (#1113, #1115, #1118); the local-music e2e can still see a probe emptying in a narrow window just
  before Start reaches the main process, harmless because the 300 ms stability check follows
  Start's own cue (#1117); `follow()` now moves the play turn when it pauses at `stopMs` (#1114).

- PL8 notes: from #273, HEAD on `/control` answers 405 (by design); from #340, the
  private-import guard does not follow names reached through a container or `self`.

- ADR 0008 notes: a replaced phone's one in-flight command frame gets its own rate window (#409
  N1: ignore commands from a closing connection); the canonical class id pattern is defined twice
  in `web/` and the backend drift test reads the Python source as text (#410); the backend image's
  web stage would need `schema/generated` if `tsc` ever ran there (#405); the class details spec
  should place "Play on this device" beside "Delete class" (#410 design review).

## Carried into PL8

- Deleting an account ends its live sessions (ADR 0002 section 12, #112 review): an acceptance
  criterion of #169.

## Carried into PL1

- ADR 0003 review notes (#14): same publication number with a different hash; a higher number
  after a removal; first song start 0 and last song end equal to class length; `song_timing`
  missing vs required windows; producer strict / reader lax mechanism; which hash after a major
  conversion; `time_in_zone_ms` key type.
- `worktree.sh rm` never deletes squash-merged branches (#13 review).

## One screen (owner, 2026-11-13)

The owner tried the Mac build on one screen: the room window hid the presenter window and its
Start button. The owner decided the class runs on one screen (plan section 3). Merged: the room
screen's controls spec (#195, #209, #214), the room window bridge (#197, #199), the controls band
with clicker keys and the room window filling a single display (#198, #207), the phone-remote
slot joined to the live client (#202, #213), its "Can't reach site" retry (#215, #218) and the
rail texts for following stopped (#208, #251; pushed at the owner's request). The presenter
window stays for a second display. The studio's one screen is mirrored on the projector (owner,
2026-11-14), so spike 2 is run that way: plan section 9 updated, the harness's one-screen mode is
#447.

## Waiting for the owner

See [owner.md](owner.md).
