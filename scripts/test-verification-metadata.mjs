// Guards player/mobile/android/gradle/verification-metadata.xml (#1194): Gradle checks every library and plugin of the
// Android build against it, and nothing in the repository switches that off. That the list is complete is shown by
// the build, which refuses a library that is not in it. No network; reads the working tree only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { readByGradle, refused } from "./gradle-switches.mjs";

const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
const file = "player/mobile/android/gradle/verification-metadata.xml";
const xml = readFileSync(join(repo, file), "utf8").replace(/\r/g, "");

it("checks metadata files too, and trusts nothing without a checksum", () => {
  const configuration = /<configuration>([\s\S]*?)<\/configuration>/.exec(xml)[1].match(/<[^/][^>]*>[^<]*/g).map((s) => s.trim());
  assert.deepEqual(configuration, ["<verify-metadata>true", "<verify-signatures>false"]);
  assert.doesNotMatch(xml, /<!--|<(trusted|ignored|key|pgp|md5|sha1)/);
});
it("has a SHA-256 for every file", () => {
  const artifacts = xml.match(/<artifact [\s\S]*?<\/artifact>/g);
  assert.equal(artifacts.length, xml.match(/<artifact\b/g).length);
  assert.ok(artifacts.length > 700, `${artifacts.length} files`);
  for (const a of artifacts) assert.match(a, /^<artifact name="[^"]+">\s*<sha256 value="[0-9a-f]{64}" origin="[^"]+"\/>\s*<\/artifact>$/);
});
it("has the one library that differs by system for all three", () => {
  const versions = [...xml.matchAll(/<component group="com\.android\.tools\.build" name="aapt2" version="([^"]+)">([\s\S]*?)<\/component>/g)];
  assert.ok(versions.length > 0);
  for (const [, version, files] of versions) for (const os of ["linux", "osx", "windows"]) assert.ok(files.includes(`"aapt2-${version}-${os}.jar"`), `${version} ${os}`);
});

const allowed = JSON.parse(readFileSync(join(repo, "scripts/gradle-switches.allowed.json"), "utf8"));
// Not read: prose, the iPhone's Swift, the two apps' own sources, which no build runs, the files of this check, and the
// spike's guard, whose tests hold forbidden lines on purpose. No build file or command may load one of them.
const SKIPPED = /\.(md|swift)$|^player\/(mobile\/android\/app|spikes\/android-follower\/(app|core))\/src\/.*\.kt$|(^|\/)(gradlew(\.bat)?|\.gitattributes)$|^player\/spikes\/android-follower\/tools\//;
const OWN = [file, "scripts/gradle-switches.allowed.json", "scripts/gradle-switches.mjs", "scripts/test-installed-gradle-files.mjs", "scripts/test-verification-metadata.mjs"];
const tracked = execFileSync("git", ["-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0").filter(Boolean);
const files = tracked.filter((path) => !SKIPPED.test(path) && !OWN.includes(path));
const read = (path) => (lstatSync(join(repo, path), { throwIfNoEntry: false })?.isFile() ? readFileSync(join(repo, path), "utf8") : "");

it("is not switched off or rewritten by any workflow, script or build file", () => {
  assert.ok(files.length > 500, `${files.length} files`);
  const found = files.flatMap((path) => {
    const text = read(path);
    return text.includes("\0") ? [] : refused(path, text, allowed[path]).map((line) => `${path}: ${line}`);
  });
  assert.deepEqual(found, [], "these lines may change how Gradle checks its downloads (why: scripts/gradle-switches.mjs). Is one meant to? Add that exact line to scripts/gradle-switches.allowed.json, in the same pull request");
});
it("allows only lines that are still there", () => {
  for (const [path, lines] of Object.entries(allowed)) {
    const seen = refused(path, read(path));
    for (const line of lines) assert.ok(seen.includes(line), `${path}: ${line}`);
  }
});
const PROJECTS = ["player/mobile/android", "player/spikes/android-follower"];
// Every file that Gradle reads because of its name or place, so there is no buildSrc, included build, version catalog,
// second settings file or properties file that nobody looked at.
const GRADLE_FILES = [
  ...PROJECTS.flatMap((dir) =>
    ["app/build.gradle.kts", "build.gradle.kts", "gradle.properties", "gradle/wrapper/gradle-wrapper.jar", "gradle/wrapper/gradle-wrapper.properties", "gradlew", "gradlew.bat", "settings.gradle.kts"].map((name) => `${dir}/${name}`),
  ),
  file,
  ...[".gitattributes", ".gitignore", "README.md", "core/build.gradle.kts"].map((name) => `player/spikes/android-follower/${name}`),
  "scripts/ci-resolve-deps.init.gradle",
].sort();
it("has no other file that Gradle reads by itself", () => {
  assert.deepEqual(tracked.filter(readByGradle).sort(), GRADLE_FILES, "add a new Gradle file to this list, after a look at what it does");
  for (const path of [
    "player/mobile/android/buildSrc/src/main/kotlin/Off.kt",
    "player/mobile/android/buildSrc/build.gradle.kts",
    "player/mobile/buildSrc/src/main/java/Off.java",
    "player/mobile/android/build-logic/src/main/kotlin/Off.kt",
    "player/mobile/android/settings.gradle",
    "player/mobile/android/app/gradle.properties",
    "player/mobile/android/app/src/other.gradle.kts",
    "player/mobile/android/gradle/libs.versions.toml",
    "player/mobile/android/gradle/gradle-daemon-jvm.properties",
    "player/mobile/android/gradle/verification-keyring.keys",
    "player/mobile/other.gradle",
    "player/mobile/deps.versions.toml",
    "scripts/init.d/other.gradle.kts",
  ]) {
    assert.ok(readByGradle(path) && !GRADLE_FILES.includes(path), path);
  }
  for (const path of ["player/mobile/android/app/src/main/kotlin/A.kt", "player/app/package.json"]) assert.ok(!readByGradle(path), path);
});
it("reads code of a build, wherever it is", () => {
  for (const path of ["player/mobile/android/buildSrc/src/main/kotlin/Off.kt", "player/mobile/x/src/main/kotlin/Off.kt"]) assert.doesNotMatch(path, SKIPPED);
  assert.notDeepEqual(refused("player/mobile/android/buildSrc/src/main/kotlin/Off.kt", "gradle.startParameter.dependencyVerificationMode = off"), []);
});
// Both hashes and the address are the ones Gradle publishes for 8.14.3 at https://services.gradle.org/versions/all.
// They change with the wrapper, never alone.
it("has Gradle's own wrapper, unchanged", () => {
  const sha = (path) => createHash("sha256").update(readFileSync(join(repo, path))).digest("hex");
  for (const dir of PROJECTS) {
    assert.equal(sha(`${dir}/gradlew`), "b187b4c52e749f5760afdd6fadc31b2a98ad35fb249bf0dff03b72650f320409", dir);
    assert.equal(sha(`${dir}/gradlew.bat`), "1d297e00bd21de3ace22b4d7f2de1f9dfa858883d66bbf7c1ccbecccec8f4f3b", dir);
    assert.equal(sha(`${dir}/gradle/wrapper/gradle-wrapper.jar`), "7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172", dir);
    // The whole file: a second line for a setting would win over the first.
    assert.deepEqual(read(`${dir}/gradle/wrapper/gradle-wrapper.properties`).replace(/\r/g, "").trim().split("\n"), [
      "distributionBase=GRADLE_USER_HOME",
      "distributionPath=wrapper/dists",
      "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip",
      "networkTimeout=10000",
      "validateDistributionUrl=true",
      "zipStoreBase=GRADLE_USER_HOME",
      "zipStorePath=wrapper/dists",
      "distributionSha256Sum=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531",
    ]);
  }
});

const CI = ".github/workflows/ci.yml";
const RELEASE = ".github/workflows/release-player.yml";
const INIT = "scripts/ci-resolve-deps.init.gradle";
const SETTINGS = "player/mobile/android/settings.gradle.kts";
const RESOLVE = "scripts/gradle-resolve-deps.sh";
const BUILD = "run: ./gradlew --no-daemon assembleRelease";
for (const [path, added] of [
  [RELEASE, `        ${BUILD} -Foff`],
  [RELEASE, `        ${BUILD} -F off`],
  [RELEASE, `        ${BUILD} -F=lenient`],
  [RELEASE, `        ${BUILD} -Msha256`],
  [RELEASE, `        ${BUILD} --dependency-verification=off`],
  [RELEASE, `        ${BUILD} --write-verification-metadata sha256`],
  [RELEASE, `        ${BUILD} $EXTRA`],
  [RELEASE, `        ${BUILD}\n          -Foff`],
  [RELEASE, `      - ${BUILD}\n\n          -Foff`],
  [RELEASE, "        run: >-\n          ./gradlew --no-daemon assembleRelease\n          -Foff"],
  [RELEASE, "        run: |\n          ./gradlew --no-daemon \\\n            -Foff assembleRelease"],
  [RELEASE, "        run: |\n          # a remark \\\n          ./gradlew -Foff assembleRelease"],
  [RELEASE, "        run: gradle --no-daemon assembleRelease"],
  [RELEASE, "        run: /opt/gradle/bin/gradle -Foff assembleRelease"],
  [RELEASE, "        uses: gradle/actions/setup-gradle@0000000000000000000000000000000000000000"],
  [RELEASE, "        run: java -jar gradle/wrapper/gradle-wrapper.jar -Foff assembleRelease"],
  [RELEASE, "        run: rm player/mobile/android/gradle/verification-metadata.xml"],
  [CI, "  GRADLE_OPTS: -Dorg.gradle.dependency.verification=off"],
  [CI, "  GRADLE_OPTS: >-\n    -Dorg.gradle.internal.repository.max.tentatives=6\n    -Dorg.gradle.dependency.verification=off"],
  [CI, "          JAVA_OPTS: $OPTIONS"],
  [CI, "          JAVA_TOOL_OPTIONS: $OPTIONS"],
  [CI, "          _JAVA_OPTIONS: $OPTIONS"],
  [CI, "          JDK_JAVA_OPTIONS: $OPTIONS"],
  [CI, "          ORG_GRADLE_PROJECT_x: $OPTIONS"],
  [CI, "          GRADLE_USER_HOME: ${{ github.workspace }}/other"],
  [CI, '        run: echo "GRADLE_OPTS=$OPTIONS" >>"$GITHUB_ENV"'],
  [CI, "        run: cp some.file ~/.gradle/gradle.properties"],
  [CI, "        run: cp some.file ~/.gradle/init.d/some.gradle"],
  [RESOLVE, 'watched_run "$left" "$log" "$log" ./gradlew --no-daemon --info -I "$init" -Foff ciResolveDependencies'],
  [RESOLVE, 'watched_run "$left" "$log" "$log" \\\n  ./gradlew --no-daemon --info -I "$init" \\\n  -Foff ciResolveDependencies'],
  [RESOLVE, "g=./gradlew"],
  [INIT, "gradle.startParameter.dependencyVerificationMode = org.gradle.api.artifacts.verification.DependencyVerificationMode.OFF"],
  [INIT, "import org.gradle.api.artifacts.verification.DependencyVerificationMode"],
  [INIT, "def p = gradle.startParameter"],
  [INIT, "configurations.all { resolutionStrategy.disableDependencyVerification() }"],
  [SETTINGS, "gradle.startParameter.setDependencyVerificationMode(mode)"],
  [SETTINGS, 'apply(from = "../../../docs/notes.md")'],
  [SETTINGS, "apply(\n    from = file)"],
  [SETTINGS, "apply { from(file) }"],
  [SETTINGS, 'includeBuild("../other")'],
  [SETTINGS, 'includeBuild("app/src")'],
  [SETTINGS, 'pluginManagement { includeBuild("app/src/main") }'],
  ["player/mobile/android/app/build.gradle.kts", 'apply(from = "https://example.test/x.gradle.kts")'],
  ["player/mobile/android/app/build.gradle.kts", 'apply(plugin = "x")'],
  ["player/mobile/android/app/build.gradle.kts", 'buildscript { dependencies { classpath(files("x.jar")) } }'],
  ["player/mobile/android/app/build.gradle.kts", '    implementation(files("libs/x.jar"))'],
  ["player/mobile/android/app/build.gradle.kts", '    implementation(fileTree("libs"))'],
  ["player/mobile/android/app/build.gradle.kts", 'System.setProperty("x", "y")'],
  ["player/mobile/android/app/build.gradle.kts", 'Class.forName(name)'],
  [INIT, "apply from: '../docs/notes.md'"],
  [INIT, "apply from: 'https://example.test/x.gradle'"],
  [INIT, "evaluate(new File(name))"],
  [INIT, 'gradle."start${name}"'],
  [INIT, "gradle.\\u0073tartParameter"],
  [RELEASE, "        run: rm player/mobile/android/gradle/*.xml"],
  [RELEASE, "        run: rm -rf player/mobile/android/gradle"],
  [RELEASE, "        run: rm -f player/mobile/android/*/*.xml"],
  [RELEASE, "        run: |\n          cd player/mobile/android/gradle\n          rm -f *"],
  [RELEASE, "        working-directory: player/mobile/android/gradle"],
  [RELEASE, "        run: rm -f *.xml"],
  [RELEASE, "        run: mv other player/mobile/android/gradle/"],
  [RELEASE, "        run: cp -r other/. player/mobile/android/"],
  [RELEASE, "        run: find player/mobile -name '*.xml' -delete"],
  [RELEASE, "        run: find player/mobile/android -type f | xargs rm"],
  [RELEASE, "        run: git checkout other -- player/mobile/android"],
  [RELEASE, "        run: cp other ~/.gradle/"],
  [RELEASE, "        run: cp other player/mobile/android/settings.gradle"],
  [RELEASE, "        run: bash docs/notes.md"],
  ["player/mobile/build.mjs", 'writeFileSync("android/x", text);'],
  ["player/mobile/android/gradle.properties", "org.gradle.dependency.verification=off"],
  ["player/mobile/android/gradle.properties", "systemProp.org.gradle.dependency.verification=off"],
  ["player/mobile/android/gradle.properties", "org.gradle.\\u0064ependency.verification=off"],
  ["player/mobile/gradle.properties", "a=b"],
  ["player/mobile/package.json", '    "android": "cd android && ./gradlew -Foff assembleDebug",'],
]) {
  it(`refuses in ${path}: ${added.trim()}`, () => {
    const text = read(path);
    assert.deepEqual(refused(path, text, allowed[path]), []);
    assert.notDeepEqual(refused(path, `${text}\n${added}\n`, allowed[path]), []);
  });
}
it("lets a remark and a cache key name a setting", () => {
  assert.deepEqual(refused(CI, "      # ./gradlew -Foff\n      key: a-${{ hashFiles('a/gradle.properties') }}\n"), []);
  assert.deepEqual(refused(INIT, "// gradle.startParameter\n"), []);
});
