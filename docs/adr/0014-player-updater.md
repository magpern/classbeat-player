# 0014. The desktop player's updater

Status: Accepted (#792; built in PL7, amended as built 2026-11-25 and five times on 2026-12-24).
Installing updates by itself waits for the owner's signing identities (docs/owner.md); until then the
player only says that a new version exists.

## Context

The plan asks for "signed automatic updates from the repository's releases" (section on the
desktop player) and lists the updater in PL7. The release workflow (#760, hardened in #784)
publishes each player version as a GitHub Release with the tag `player-vX.Y.Z`: one
`classbeat-player-<system>-<cpu>-unsigned.tar.gz` per target (linux-x64, macos-arm64, macos-x64,
windows-x64) and a `SHA256SUMS` file. The builds are unsigned until the owner provides an Apple
Developer membership and a Windows signing identity (docs/owner.md). The repository is public, so
its releases can be read without an account.

An updater is a way to run new code on every studio's computer. A wrong or stolen release must
not become an installed player, and an update must never interrupt a class.

## Decision

### 1. The feed

- The player reads the repository's releases from GitHub's REST API over `https:` only, from a
  fixed address built into the app
  (`https://api.github.com/repos/magpern/classbeat-player/releases?per_page=100`). Only that first
  page is read; a player release older than the newest 100 releases is never offered.
- A setting in the main process's settings file may point it at another `https:` address that
  serves the same shape. The renderer can never read or set that address. While the player only
  tells (section 2), the address changes what is displayed and nothing else; when installing is
  switched on, the signer check of section 2 holds whatever the address.
- It considers only published, non-draft releases whose tag is `player-v` followed by a SemVer
  version. A release is a pre-release when its tag has a hyphen part, the rule of the download
  page (docs/design/download.md); the API's `prerelease` flag is ignored. Unlike the page, which
  shows the highest pre-release when no stable release exists, the player considers pre-releases
  only when the user has turned on "Pre-releases" in its settings (off by default); with that off
  and no stable release, it reports "up to date".
- The request carries no cookie, account token, device identifier or class data, only a
  `User-Agent` naming the player and its version. It is made from the main process with Node's
  `fetch` (not `net.fetch` on the app's session, whose request filter would refuse it), following
  the pattern of `pairing/http.ts`: `redirect: "manual"` (a redirect is "could not check"), a
  10-second `AbortSignal.timeout`, and a read capped at 1 MiB. A reply that is not 200, too large,
  not JSON or the wrong shape is "could not check", never a partial result.
- The player checks at start and then every 6 hours while it runs, and when the user presses
  "Check now". A setting turns the automatic checks off; "Check now" still works.

### 2. What the player does with a newer version: tell, then (later) install

**Now: tell only.** When the feed has a newer version, the player shows a notice outside the
class (in the class list and in settings) with the version and a button that opens the release's
page in the system browser. The renderer cannot navigate or open windows (`hardening.ts`), so the
button calls the bridge's "open release page", which takes no argument. The main process builds
the address itself from the validated version it holds,
`https://github.com/magpern/classbeat-player/releases/tag/player-v<version>` where `<version>` has
passed the SemVer check, and opens it with `shell.openExternal`. No address from the feed or the
renderer is ever opened. The player downloads nothing and installs nothing.

**After signing: install.** Installing by itself is switched on only for a system whose build is
code-signed, and only with all of these:
- the archive's SHA-256 matches its line in the release's `SHA256SUMS` (this catches a broken
  download, not a forged release, because both come from the same place);
- the operating system's signature check passes, and the signer is the identity pinned in the
  running app (the Apple Team ID on macOS, the publisher on Windows), so a release built by anyone
  else is refused even if it is on the repository's releases;
- the new version is strictly higher than the running one (no downgrade, and no "same version
  again"), compared using the version recorded inside the signed package, not the feed's tag.

The Linux build has no operating-system signature and stays on "tell only" until an amendment to
this ADR pins a signing key for it. The install mechanism (Electron's own updater or another) is
chosen in that amendment, behind an interface, and reviewed at top tier. That amendment pins, on
macOS, the full designated requirement (Team ID and bundle identifier) and requires notarisation,
and on Windows, the certificate's subject and issuer or its thumbprint, not a publisher name alone.

### 3. Never during a class

- No notice is shown while a class is playing or paused mid-class, and a check that ends during a
  class keeps its result until the class ends.
- An install is applied only at the next start of the player (or when the user chooses "Restart
  to update" outside a class), never while a class is open.

### 4. Rollback

When installing is switched on, the previous version is kept. A start marker naming the new
version is written before the new version is launched, and the new version clears it once the
class list has rendered. The marker is checked by something that runs before the new version's own
code, so a build that fails before its code runs is still caught: a small launcher kept from the
previous version, or the install mechanism's own first-run check. The amendment of section 2
names which. If a start finds the marker of the same new version twice in a row, it goes back to
the kept version and marks the new one as skipped; it is offered again only when a higher version
appears.

### 5. Where it lives

- A pure module (`player/app/src/core/update/`) holds the rules: reading a feed reply into release
  records, picking the latest per channel, comparing versions, the class gate and the rollback
  state. It imports no I/O.
- The main process holds the fetch, the timer and the settings. It gives the renderer these
  bridge calls only:
  - the update status: the current version, the latest version, and "up to date", "newer",
    "checking" or "could not check";
  - "check now";
  - "open release page", which takes no argument;
  - two setters that each take one boolean: automatic checks on or off, and pre-releases on or
    off. A value that is not a boolean is refused.

  The renderer never gets or sets a URL, a file path, the feed address, or a way to start an
  install. The shell hardening (`hardening.ts` and `web-preferences.ts`: sandbox, context
  isolation, refused navigation and windows) is unchanged.

### 6. Tests

The pure module is table-tested with recorded feed replies in `player/app/test/fixtures/updates/`:
the stable and pre-release choice, drafts, foreign tags, a malformed or oversize reply, an older or
equal version, the class gate and the rollback steps. The main-process part is tested against an
injected fake feed. Nothing in CI calls GitHub or any other host.

## How the work splits

1. design: the update notice in the class list and the "Updates" part of settings ("Check now",
   automatic checks, pre-releases), with the "could not check" and "up to date" states (Designer,
   spec and mock-ups).
2. player: the pure update module and its fixtures. Security-critical.
3. player: the main-process checker, settings and the two bridge calls, and the notice built
   against the spec (after 1 and 2). Security-critical; a user sees it.
4. Later, when the owner provides signing: an amendment to this ADR choosing the install
   mechanism, then its build.

## Alternatives

- **Install unsigned builds checked only by `SHA256SUMS`.** Rejected: the checksum comes from the
  same release as the archive, so it proves nothing about who built it.
- **Read the feed from the classbeat site's `releases.json`.** Possible later through the feed
  setting; not the default, because the site is not deployed yet and would add a server we run to
  the update path.
- **GitHub's "latest release" address.** Rejected: it is per repository, not per tag prefix, and
  ignores the pre-release choice.
- **No updater; users visit the download page.** Studios would stay on old versions; the plan asks
  for updates.

## Consequences

- PL7's updater can be built and tested now; the player tells users about new versions on every
  system. Installing by itself waits for signing.
- Every player makes an anonymous request to GitHub every 6 hours. Many players behind one address
  stay well under GitHub's unauthenticated limit at that rate; a studio that blocks GitHub sees
  "could not check" and can turn checks off.
- A change to the release tag or asset names in the workflow must keep this ADR's feed rules, or
  amend them.

## Amendment, 2026-11-25: as built (#798, #808, #811, #815, #816)

Records two behaviours of the built updater that sections 3 and 4 did not spell out. Nothing else
changes.

1. **Rollback skips a range, not one version.** Once a version is marked as skipped, no version
   at or below it is offered; only a strictly higher one is (`core/update/rollback.ts`). This is
   what section 4's "offered again only when a higher version appears" means for older versions
   too: a rollback never leads to an offer of a version older than the one that failed.
2. **A failed check drops the notice.** When a check ends in "could not check", the class list
   shows no update notice, while settings keep showing the latest version the last successful
   check found (`core/update/view.ts`; updates.md, "Latest version"). Before any check has run,
   the status is "could not check" with the detail "No check has run yet. Press Check now." and
   no notice (#811, #816). While a check runs, the last result and its notice stay.

## Amendment, 2026-12-24: the package's own names (#1300)

Section 2 will pin the identity of an installed build, so a package has one from now on.

1. **Names.** The executable, the process, the macOS bundle and its helpers, and the app's name are
   `classbeat-player`; people read `classbeat player` (macOS display name, Windows file description and
   product name). The macOS bundle identifier is `org.classbeat.player`, as on the phones, and the
   helpers' is `org.classbeat.player.helper`. They are set in one place,
   `player/app/packaging/names.ts`, and none of the framework's own names is left on an executable. The
   framework's start page is not in the package. The app's name was already `classbeat-player`, so the
   data folder and the keychain entry keep their names. The archive names of section 1 do not change.
2. **A package knows that it is one.** Electron decides that by the executable's name. In a package
   nothing that is meant for development and tests has an effect: the backend's address is HTTPS only,
   the pairing is kept in the system's keychain only, there is no test mix source, and every renderer
   is sandboxed (a package started with `--no-sandbox` starts again without it; the next amendment makes that the rule for every switch). A new switch or setting of that kind is honoured only when `app.isPackaged` is false,
   and is added to `player/app/packaging/report.ts`.
3. **Every package is started before it is kept**, by CI and by the release workflow
   (`player/app/packaging/check-package.ts`; the release runbook, section 4a). The app has no switch for
   it: the check puts its own entry point into its own unpacked copy. The same copy under the
   framework's executable name must fail the check.
4. **Windows version resource.** It is written with `resedit` (a development dependency pinned in the
   lockfile, JavaScript only, one dependency of its own), because no tool on the runners edits it.
   Alternatives: `rcedit` ships a Windows program inside its package; `@electron/packager` brings
   seventeen direct dependencies and its own download of the runtime.
5. **Signing.** The builds stay unsigned (docs/owner.md). Names are set before signing would happen,
   so a signature covers them.

## Amendment, 2026-12-24: a release knows its own version (#1309)

Section 1 compares the feed with the running player's version, so a package has to carry the right one.

1. **One source: the tag.** `scripts/check-release-tag.sh` checks it once, and the release workflow hands
   its version to every build in `PLAYER_VERSION`, as an environment variable and never in a command line.
   Nothing in the repository holds a release's version. Beside SemVer, the check refuses a version that does
   not fit everywhere it goes: more than 40 characters (pairing sends it to the backend) or a number above
   999 (the Android version code is made from the three).
2. **A build without a version is a development build.** It reports the word `development`, which is no
   SemVer version. It compares with nothing, so by the rule in `core/update/status.ts` the status is "could
   not check" and nothing is offered. Every unpackaged run counts as one. The safest default: a number such
   as `0.0.0` would be offered every release. A `PLAYER_VERSION` that is set but is no version makes no
   package, so a release never becomes a development build by mistake.
3. **Pre-releases** stay as section 1 has them: the user's setting decides, not the installed version. A
   player on a pre-release with "Pre-releases" off is offered stable releases only.
4. **Checked in every archive** before it is kept, against the version asked for: in the app, in the update
   check, and as macOS and Windows read it; the same copy with another version must fail. The runbook,
   section 4b, lists where each system keeps it.

## Amendment, 2026-12-24: a hardened package (#1308)

An installed build has one identity (above) and from now on one behaviour, whatever it is started with.

1. **The framework's build settings ("fuses")** are written into every package, all of them, from one
   list with the reason for each: `player/app/packaging/fuses.ts`. Whatever serves developing is off. A
   framework version with a setting that is not in the list fails packaging, so each one is decided.
2. **The app's files are one archive** (`app.asar`) and the app is loaded from nowhere else. Its hash is in
   the macOS property list and in the Windows executable, and the framework compares each file with it
   there; it has no such check on Linux.
3. **One setting stays as the framework has it although a stricter value exists:** the extra rights of
   `file:` pages. Without them the framework reads no page out of an archive. The app gives those rights no
   use: each page's policy allows no request, frame or worker, and the session cancels every request but
   the app's own files. Turning it off means serving the pages from a scheme of the app's own. (Done since:
   the amendment for #1329, below.)
4. **What a package takes** from the command line and the environment is a list with the reason for each
   entry, `player/app/src/core/clean-start.ts`, applied by the first module that the app loads. With a
   switch that is not listed the package starts again without it, once: the second start carries a mark
   and ends instead of starting a third. For a variable that is not listed:
   - **Linux:** the package starts again, whichever variable it is. The framework starts the helpers that
     its page and graphics processes come from before the app's first line, so taking a variable out of
     the app's own process is not enough there. Most desktops set some variable that is not listed, so two
     starts are the usual case; the first one costs about a ninth of a second. The list does not grow to
     save it.
   - **macOS and Windows:** every other process is started after the app's first line and gets what the
     app's own process has then. The variable is taken out there, and the package starts again only for the
     kinds that the framework or the system's loader reads before that line.

   The package check looks at the environment of every process that the app runs, on each system. The
   programs that read the music state get the system's own variables only. An unpackaged build is not touched.
5. **Requests.** The framework makes none of its own: it has no host that it can reach and no dictionary to
   fetch. The app's calls are made by Node, as before. They have never used the system's proxy setting, and
   still do not; a studio that needs a proxy sets `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` (and `NO_PROXY`),
   which are on the list. Certificates are checked through a proxy as without one.
6. **Signing.** On macOS the framework's file changes, so it gets a new signature without an identity
   where it had one (arm64); the executable's own is left alone, because the keychain knows the app by it.
   Signing with an identity goes last, after the names, the hash and the settings, and replaces them.
7. **Tools.** `@electron/fuses` and `@electron/asar`, the framework's own, are development dependencies
   pinned in the lockfile. They run only while packaging and checking, and nothing of them is in a package.

`player/app/packaging/check-package.ts` holds all of this on every finished archive (the release runbook,
section 4a).

## Amendment, 2026-12-24: a released app knows its server's address (#1335)

Until now the desktop app had its server's address only from the setting `PLAYER_BACKEND_ORIGIN` in its
environment, so whoever installed a release could not pair. The phone apps have the address in the build.

1. **In the build.** The packaging takes `PLAYER_BACKEND_ORIGIN` as an environment value and writes the
   address into the app's own manifest, beside the version (`player/app/packaging/address.ts`). It is inside
   the archive, so a changed one is refused on macOS and Windows like every other file of the app.
2. **One rule**, at build time and at every start: `parseBackendOrigin` in
   `player/app/src/core/pairing/origin.ts`, as a package applies it. HTTPS, an origin and nothing more.
3. **The setting still wins** when the app is started with it, for tests, development and a studio with a
   server of its own.
4. **No value stands in for another.** A setting that is there but empty or not valid is no address, also when
   the build has one, and an address in the build that is not valid is none. The app then says that no server
   address is set and asks no server.
5. **A release has an address or is not made.** The release workflow reads the repository variable
   `PLAYER_BACKEND_ORIGIN` once, in its first job. Missing or not valid, the run ends there. A package is not
   made either with a value that is set but is no address, so one that was lost on the way does not become a
   package without. Every build that is no release carries none and says what it said before. The Android app
   gets the same address (#1339), so that first job asks for the phone apps' rule too, which is stricter: small
   letters, digits, hyphens and dots. The signed app's address is read again before it is published.
6. **A pairing belongs to the server that gave it.** The keychain entry holds that server's address, and
   the token, class sync and live sessions use that one and never the build's. After an update to a release with
   another address the app stays paired with its first server. Only a new pairing goes to the new address,
   without the old token, and what was stored counts as another account's, because the address is part of the
   key it is stored under. Alternative: end such a pairing at the start. Rejected for now: it would unpair every
   installed app by one changed variable, a mistake in it included.
7. **Pages.** No page of the app can read the address in the build or set it. As before, the app shows two
   addresses on its server: the pairing page while a code waits, and the control page of a live session.

Alternative to the manifest: a constant put into the script when it is bundled. Then the package check could
not give its own copy the address of a local server without building the app again.

`player/app/packaging/check-package.ts` holds items 1 to 4 on every archive (the release runbook, sections 4a and 4c).

## Amendment, 2026-12-24: the pages have a scheme of their own (#1329)

Until now the app opened its pages as files, so the framework's extra rights for `file:` pages had to stay on
(the amendment for #1308, item 3). Now no page is a file, and that setting is off in every package.

1. **Three origins, one for each page:** `cbp-app://list/classlist.html`, `cbp-app://presenter/presenter.html` and
   `cbp-app://room/room.html`. An address and an origin then belong to one page, which is what the bridge
   compares, and `'self'` in a page's policy means that page's files only. The policies themselves are
   unchanged.
2. **An exact list.** `player/app/src/core/app-address.ts` holds every address, the one file it means and its
   type. An address counts only when it is one of them letter for letter: a query, a fragment, an encoded or
   doubled slash, another host or another scheme is nothing. The name of the file comes from the list and
   never from the request.
3. **Who gets what.** Only a GET is answered. A page is given only when the shell itself opens it, any other file
   only to the page that it belongs to, by the origin that the framework names for the request
   (`initiatorOrigin`, which a page cannot set). The session's request filter and the scheme's handler
   (`main/app-pages.ts`) both ask this rule. Whatever is refused ends as a network error with no text.
4. **One privilege, `standard`:** an address then has a host, which gives a page its origin, its relative names
   and a meaning for `'self'`. The framework's others are not given, because nothing needs them:

   | Not given | Why not |
   |---|---|
   | `secure` | No page uses anything that asks for a secure context |
   | `supportFetchAPI` | Each page's policy lets it fetch nothing |
   | `corsEnabled` | No file is asked for by another origin |
   | `stream` | It is for sound and film; those have schemes of their own (ADR 0013, ADR 0017) |
   | `bypassCSP` | The policies hold |
   | `allowServiceWorkers` | There is no worker |
   | `codeCache` | Nothing of a page is kept on the device |
   | `allowExtensions` | There is none |

5. **The bridge** answers a frame only when its window, its address and its origin are all those of the page.
6. **The files' hashes.** The handler reads with Node's own call, for which the framework compares each file in
   the archive with its hash as it did for pages opened as files (macOS, Windows).
7. **What a page kept under the old origin:** nothing. No page has ever stored anything in the browser. All that
   the app keeps is written by its main process, in the data folder and the keychain, which do not change.
8. **Install folder.** Its name is no part of any address any more.

Alternatives: one host for all pages (rejected, item 1); `secure` as well, as the framework's example has it
(rejected, item 4: to be decided when a page first needs it); reading with the framework's `net.fetch` of a
`file:` address, as in its example (rejected: it makes an address out of a path again).

The package check reads the setting from every archive and must see one that has it on. It opens the three
pages by their addresses, and files beside them, by the scheme and as files, which must not open.
