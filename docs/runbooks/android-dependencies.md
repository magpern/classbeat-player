# Runbook: updating an Android library

The Android app's build checks every library against a list of checksums,
`player/mobile/android/gradle/verification-metadata.xml` (#1194, #1204). This is what to do when a pull
request, Dependabot's or anyone's, updates one.

The pull request is red until its new checksums are in. On its branch:
```
cd player/mobile && npm ci && npm run build && cd android
./gradlew --no-daemon -I ../../../scripts/ci-resolve-deps.init.gradle --write-verification-metadata sha256 \
  ciResolveDependencies testDebugUnitTest testReleaseUnitTest assembleDebug assembleRelease
```
Then, before committing the list to the same pull request:
1. **Read the diff.** Only the updated libraries and what they bring may be new.
2. **Compare each new file with its repository.** The list holds SHA-256, while Maven Central and dl.google.com mostly publish only a `.sha1`. So download the file once from the repository and hash that same file both ways: its SHA-1 must be the one in the `.sha1` beside it, and its SHA-256 the one in the list.
   ```
   curl -fsSLO <address of the file>; curl -fsSL <address of the file>.sha1; echo
   sha1sum <file>; sha256sum <file>     # macOS: shasum -a 1, shasum -a 256
   ```
3. **Stop if an `also-trust` line appears.** It means that a file with a known name and version now has other bytes. Do not commit it, and do not edit it away: find out why first. A test refuses the line.
4. **Remove the old versions by hand.** Gradle only adds. Delete the `<component>` of a version that nothing uses any more, then run the same command without `--write-verification-metadata sha256`: it fails if one was still needed.
5. **For a new Android Gradle plugin,** add `aapt2`'s `osx` and `windows` files too. A test asks for them.

Never switch the check off or soften it. A pull request that changes a line about it, on purpose, also changes `scripts/gradle-switches.allowed.json`, where the review sees it.

## Limits
- The Android spike (`player/spikes/android-follower`, the `android` job) has no such list. It is throwaway code that is never released.
- Gradle reads a cached POM from its own parsed copy, so a changed POM file in the cache has no effect and is not reported. A changed POM is refused when it is downloaded, and a changed library is refused always.
- Signatures are not checked, only checksums.
