# Runbook: release the desktop player

Files: `.github/workflows/release-player.yml`, `scripts/check-release-tag.sh`,
`scripts/package-desktop.sh`, `player/app/packaging/`, `scripts/release-player-assets.sh`,
`scripts/test-release-player.sh`, `scripts/test-release-address.sh`, `scripts/check-apk-address.sh`.
Download page: [docs/design/download.md](../design/download.md). Updater design: ADR 0014
(accepted; the player only tells of a new version until the builds are signed). The backend's own runbook is [backend-deploy.md](backend-deploy.md).

A release is a tag. Pushing a `player-vX.Y.Z` tag on a commit of `main` makes the workflow build
the player for four targets, write `SHA256SUMS` and publish a GitHub Release with the archives.
**The builds are unsigned** (see section 6). Before the first release the owner sets the server's address
once (section 4c); without it a release stops. The workflow holds no secrets and never creates,
moves or deletes a tag.

## 1. Choose the version and the tag

1. Pick the next SemVer 2.0.0 version `X.Y.Z`. The tag is `player-v` plus the version:
   `player-v0.1.0`.
2. A tag with a hyphen part is a **pre-release**: `player-v0.2.0-rc.1`. The release is then marked
   "Pre-release" on GitHub and on the download page. A tag without a hyphen is a stable release.
3. The tag must be on a commit that is on `main`, and `main` must be green. The workflow refuses a
   tag that is not SemVer (leading zeros, a missing part) or whose commit is not on `main`, before
   anything is built.
4. The tag is the only place where the version is written: nothing in the repository is edited for a
   release (section 4b). Each number is at most 999 and the whole version at most 40 characters; the
   workflow refuses another tag.
5. Never reuse a version. A version once pushed is spent, even if its release failed.

## 2. Dry run first (workflow_dispatch)

A dry run builds every target and writes `SHA256SUMS` but publishes nothing.

1. On GitHub: Actions, "release-player", "Run workflow". Pick the branch `main` and leave
   "dry_run" ticked (the default). Or from a terminal:

   ```bash
   gh workflow run release-player.yml --ref main -f dry_run=true
   gh run list --workflow release-player.yml --limit 3
   ```

2. Wait for all jobs. The `checksums` job prints `SHA256SUMS` in its log and in the run summary:
   four lines, one per archive. The step "Check the server's address" of the `verify` job says which address
   a release would carry, or that a release would stop there; the packages of a dry run carry none
   (section 4c). The archives and `SHA256SUMS` are kept as the artifact
   `release-player-assets` for 7 days, for inspection.
3. A dispatch with `dry_run` unticked is refused unless it runs on a `player-v` tag. Publish by
   pushing a tag (section 3), not by dispatch from a branch.
4. A pull request that changes the workflow or its scripts runs the same dry run on its own.

## 3. Push the tag

From a clean checkout, with `main` at the commit to release:

```bash
git fetch origin main
git tag -a player-vX.Y.Z -m "player-vX.Y.Z" origin/main
git push origin player-vX.Y.Z
gh run list --workflow release-player.yml --limit 3
```

Replace `X.Y.Z` (add `-rc.1` for a pre-release). The push starts the workflow; follow it with
`gh run watch <run-id>`. If it fails, read section 7.

## 4. What the workflow checks and publishes

| Job | What it does |
|---|---|
| `verify` | Runs `scripts/test-release-player.sh`. Checks the tag with `scripts/check-release-tag.sh`: SemVer, and the tagged commit is an ancestor of `main`. Sets the version, the pre-release flag and the Android version code (section 4b). For a release, checks the server's address (section 4c). A tag or an address that fails stops the run before any build |
| `build` | One runner per target: Linux x64, macOS Apple silicon (arm64), macOS Intel (x64), Windows x64. Each checks that the runner's CPU matches the target, then `npm ci`, fetches the Electron runtime, `npm run build` and `scripts/package-desktop.sh`, and starts the archive with `player/app/packaging/check-package.ts` (section 4a). No npm cache |
| `checksums` | Collects the four archives and runs `scripts/release-player-assets.sh`: fails if an archive is missing or empty, or if any other file is present; writes `SHA256SUMS` and `RELEASE_NOTES.md` |
| `publish` | Runs only for an accepted `player-v` tag, never on a pull request. Runs `sha256sum -c --strict SHA256SUMS` and checks that every archive has a line. Checks that the remote tag still points at the built commit (a moved or deleted tag fails here). Then `gh release create --verify-tag` with the notes and the files |

What a release holds:

| File | System |
|---|---|
| `classbeat-player-macos-arm64-unsigned.tar.gz` | macOS, Apple silicon |
| `classbeat-player-macos-x64-unsigned.tar.gz` | macOS, Intel |
| `classbeat-player-windows-x64-unsigned.tar.gz` | Windows x64 |
| `classbeat-player-linux-x64-unsigned.tar.gz` | Linux x64 |
| `SHA256SUMS` | One line per archive, `sha256sum` format |

The release title is "classbeat player X.Y.Z". The notes are `RELEASE_NOTES.md` (it says the builds
are unsigned) above GitHub's generated notes. An existing release is never replaced: `gh` fails
instead. Check the result:

```bash
gh release view player-vX.Y.Z --repo magpern/classbeat-player
```

## 4a. The names, and the check of every package

`scripts/package-desktop.sh` gives the runtime the app's own names with
`player/app/packaging/name-package.ts`; the names are in `player/app/packaging/names.ts` and nowhere
else (ADR 0014, amendment of 2026-12-24). Then `packaging/harden-package.ts` puts the app's files into one
archive, writes the framework's build settings (`packaging/fuses.ts`) and signs what that changed on macOS
(ADR 0014, the amendment for #1308). Real signing goes after both.

CI starts every archive it builds, in the `desktop-app` job of each pull request that touches the player
and in this workflow's `build` job, before the archive is kept. `check-package.ts` unpacks it into a folder
with an awkward name (section 5), reads the framework's settings back from it, and:

1. starts it as shipped: it runs under its own process names, and a second start ends by itself and
   leaves the first running;
2. starts it again with `packaging/probe.cjs` as its entry point, a file that exists only in the
   check's own copy. The app must say that it is packaged, and nothing meant for development and tests
   may have an effect. Nor may a switch or a variable that a package does not take: the environment of every
   process that the app runs is looked at. Neither the app nor the framework may ask for any host but the
   configured backend (the app's own update check is off in this run). Its three pages open out of the
   archive, and no other file there does;
3. on macOS and Windows, changes one of the app's files in that copy, which must then not start; and gives
   the copy one other build setting, which the check must see;
4. starts that copy with no setting at all, with the address of the check's own server on this computer in
   it, then with an address that a package does not take, and with none (section 4c): the app comes to that
   server in the first case, and in the others it says that no server address is set and asks no server;
5. renames the executable of that copy back to the framework's name, where the same check must fail.

It also compares the version, in the app and as the system reads it, with the one asked for (section 4b),
and the server's address in the archive with the one asked for (section 4c).
The same copy with another version must fail.

To run it by hand on an archive for the system you are on, from `player/app` (Linux: put `xvfb-run -a`
in front if there is no display):

```bash
node packaging/check-package.ts /path/to/classbeat-player-<system>-unsigned.tar.gz
```

A red check means that the archive must not be released: fix the packaging, never the check.

A new version of the framework may bring a new build setting. Packaging then fails until it is decided in
`packaging/fuses.ts`. A switch or a variable that a studio needs is added, with its reason, to
`player/app/src/core/clean-start.ts`; everything else has no effect in a package.

**A studio behind a proxy** starts the player with `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY=http://<proxy>:<port>`
in its environment (and `NO_PROXY` for what goes direct). The player does not read the system's proxy setting.

## 4b. The version

`scripts/check-release-tag.sh` takes the version from the tag, and the workflow hands it to every build in
the setting `PLAYER_VERSION` (ADR 0014, second amendment of 2026-12-24). It is then what the app reports,
what the update check compares, and what the system shows:

| Build | Where the version is | A build with no version |
|---|---|---|
| Desktop, all | The app's own version, in Settings under "Updates" | `development`; offered no update |
| macOS | Finder's version: the version. The build number: `X.Y.Z` | `development`, build `0.0.0` |
| Windows | Product version and file version: the version. Their numeric form: `X.Y.Z.0` | `development`, `0.0.0.0` |
| Android | Version name: the version. Version code: `(X * 1000000 + Y * 1000 + Z) * 2`, plus 2, or plus 1 for a pre-release | `development`, code 1 |
| iPhone and iPad | Not built by this workflow. Whoever builds a release gives `MARKETING_VERSION=X.Y.Z` and a higher `CURRENT_PROJECT_VERSION` to the build | `0.0.0`, build 1 |

A build with no version is one made by `ci.yml`, by `scripts/build-mac.sh` or by hand. A dry run carries
`0.0.1-dry-run.g<commit>`, which is below release 0.0.1.

The package check compares the version in each archive with the one asked for, and
`scripts/check-apk-version.sh` does so for the Android app. To check a release's archive by hand, set the
version and the server's address (section 4c).

## 4c. The server's address

A released app knows the address of its server. For the desktop, the packaging writes it into the app's own
manifest (ADR 0014, the amendment for #1335). For Android, Gradle writes it into the app as a constant (#1339).
Both builds are given the same address.

**The owner's step, once, before the first release.** On GitHub: Settings, "Secrets and variables",
"Actions", the tab "Variables", "New repository variable". Name `PLAYER_BACKEND_ORIGIN`, value the server's
address, for example `https://player.example.com`. It is not a secret: everyone who has the app can read it.
Then make a dry run (section 2), which says whether a release would take it.

- It is HTTPS, a host in small letters and perhaps a port, and nothing more: no path and no user name. The host is
  letters, digits and hyphens with dots between them. The desktop app alone would take more (`*`, `_`, an
  address in brackets), the phone apps do not, so a release takes only what both do.
- It is the same as the server's `PLAYER_SITE_ORIGIN` ([backend-deploy.md](backend-deploy.md)). The app opens
  a pairing page only on the address that it pairs with, so with another one no computer can pair.
- If it is missing or not valid, a release stops in the `verify` job, before any build, and says why.

| Build | The address in it |
|---|---|
| A release (a `player-v` tag) | The variable's, as `verify` checked it |
| A dry run, a pull request, `ci.yml`, by hand | None: pairing says "no server address is set". An Android debug build has `http://127.0.0.1:8000` |
| By hand, with `PLAYER_BACKEND_ORIGIN` set for `scripts/package-desktop.sh` | That one; if it is not valid, no package is made |
| Android by hand, with `PLAYER_BACKEND_ORIGIN` set for Gradle, or `-Pclassbeat.backendOrigin=https://...` (not both) | That one; if it is empty or not valid, the build fails |
| iPhone and iPad, by hand | The one that whoever builds it writes into the app: use the same ([ios-on-the-mac.md](ios-on-the-mac.md)) |

**A studio with a server of its own** starts the desktop app with `PLAYER_BACKEND_ORIGIN` set in its environment. The
setting wins over the address in the build. If it is empty or not valid, the app says that no server
address is set; it does not go on to the one in the build.

**Another address later.** Change the variable and make a new release. An installed app that is paired stays
with the server that it was paired with, also after the new version is installed, and its pairing is never
sent to the new address. To move, press "Unpair this computer", then "Pair this computer". So keep the old address answering
until everyone has moved.

To check a release's archive by hand, set both: `PLAYER_VERSION=X.Y.Z PLAYER_BACKEND_ORIGIN=https://... node
packaging/check-package.ts <archive>`.

The workflow does so for the Android app with `scripts/check-apk-address.sh`: on the APK as it is built, where a
dry run must have none, and again on the signed APK, against the address from `verify`. By hand:
`DEXDUMP=$ANDROID_HOME/build-tools/36.0.0/dexdump PLAYER_BACKEND_ORIGIN=https://... bash
scripts/check-apk-address.sh <apk>`. An Android phone has no setting that wins over the address in the build.

## 5. Verify an archive against SHA256SUMS

Download the archive for your system and `SHA256SUMS` from the release page
(`https://github.com/magpern/classbeat-player/releases`) into one empty folder. The checksum is
64 hex characters; compare it with the line for your file in `SHA256SUMS`.

**macOS** (Terminal), in that folder:

```bash
shasum -a 256 classbeat-player-macos-arm64-unsigned.tar.gz
grep classbeat-player-macos-arm64-unsigned.tar.gz SHA256SUMS
```

Use the `macos-x64` name on an Intel Mac. The two hashes must be identical.

**Linux**, in that folder:

```bash
sha256sum -c SHA256SUMS --ignore-missing
```

It prints `OK` for the file you downloaded. `--ignore-missing` skips the archives you did not
download.

**Windows** (PowerShell), in that folder:

```powershell
(Get-FileHash .\classbeat-player-windows-x64-unsigned.tar.gz -Algorithm SHA256).Hash.ToLower()
Select-String classbeat-player-windows-x64-unsigned.tar.gz SHA256SUMS
```

The first command prints the hash; the second prints the line from `SHA256SUMS`. They must be
identical (`certutil -hashfile <file> SHA256` also works in Command Prompt). A different hash means
the file is damaged or is not the release's file: delete it and download again; if it still
differs, do not open it and tell the owner.

Unpack with `tar -xzf <file>` (Windows 10 and later include `tar`). The archive holds one folder,
`classbeat-player-<system>`, with the runtime and the built app. Open `classbeat-player.app`
(macOS), `classbeat-player.exe` (Windows) or `classbeat-player` (Linux) inside it.

On Linux the app always runs in Chromium's sandbox, which needs unprivileged user namespaces. A system
that restricts them (Ubuntu 23.10 and later do) needs the sandbox helper in the folder set up once
instead: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`. The Linux archive says
so in its `README.txt` (`player/app/packaging/ubuntu.ts`).

The folder may be anywhere and have any name, on all three systems (#1310): the app compares its pages'
addresses by the file they mean (`player/app/src/core/app-address.ts`). The exception is a Windows network
path through this computer's own name `localhost` (`\\localhost\share`): use the drive's path, or the
computer's name, there. One limit is Electron's own: on
Linux with no language set (`LANG` empty or `C`, which a desktop session does not have) a folder whose path
has letters outside ASCII cannot be used, and the app closes its window.

## 6. Unsigned builds

Code signing and macOS notarisation need the owner's signing identities (an Apple Developer
membership and a Windows signing identity; see [docs/owner.md](../owner.md)). Until the owner
provides them, **every release is unsigned**: the workflow has no signing step and holds no
secrets, and the file names carry `-unsigned`.

What a user sees:

- **macOS:** Gatekeeper refuses to open the app at first, with a message that it is from an
  unidentified developer or cannot be checked. On a Mac managed by a company that blocks apps from
  unknown sources, it may not open at all (docs/owner.md).
- **Windows:** SmartScreen warns that the publisher is unknown.
- **Linux:** no warning.

The release notes and the [download page](../design/download.md) say the builds are unsigned. The
wording of how to open an unsigned build is the owner's (download.md, open item 1); do not invent
it here. When signing exists, the workflow gains signing steps and this section is updated in the
same pull request.

## 7. Rollback

- **Never move or delete a pushed tag.** Not to retry, not to fix a mistake. The workflow checks
  that the tag still points at the built commit, and a moved tag breaks anyone who fetched it.
- **Fix forward.** Merge the fix to `main`, pick the next version (a new patch, or the next
  pre-release number) and release it by sections 1 to 4.
- **A bad release stays visible** until the fix is out. To warn people, the owner may edit its
  notes on GitHub; do not delete the release or its assets.
- **Tell users to reinstall the previous archive** from its own release page (the older
  `player-vX.Y.Z` release), verified against that release's `SHA256SUMS` (section 5). The player
  does not update itself yet (ADR 0014: it only tells of a new version), so a user stays on the
  version they installed until they install another.
- **A failed run** (a red job before `publish`) published nothing: fix the cause and push a new
  tag. If `publish` itself failed after creating the release, treat the version as spent too.

## 8. After a release: the download page

The download page shows the latest release, read when the site is built (download.md, "Where the
data comes from"). A new release shows only after the site is rebuilt.

1. Rebuild and redeploy the site (the deploy is the owner's; see
   [backend-deploy.md](backend-deploy.md)).
2. The page's data file, `releases.json`, is generated from the release's published files by the
   last step of the `publish` job (`scripts/site-releases-json.mjs`, #793). The step opens a pull
   request with the new file on a branch `site-releases-<tag>`; no change means no pull request.
   - It needs the repository setting "Allow GitHub Actions to create and approve pull requests"
     (owner, [owner.md](../owner.md)). Without it the step fails after the release was created:
     the release stands, `publish` shows red, and a `site-releases-<tag>` branch may be left over.
     Open the pull request from that branch by hand, or delete the branch and rerun the job.
   - A pull request opened with `GITHUB_TOKEN` starts no CI by itself. Push a commit to it or rerun
     its checks, then review and merge it like any other screens-lane pull request.
3. The backend's `/download` route serves the page and its files from a fixed list (#794).
4. After the rebuild, open the download page and check that the version, the pre-release mark and
   the four checksums match `SHA256SUMS` of the release.
