// The Android build also runs a build file that is not in the repository: the one in Capacitor's npm package
// (player/mobile/android/settings.gradle.kts). It is held to the same rule as ours (scripts/gradle-switches.mjs, #1194),
// so an update of Capacitor cannot change how Gradle checks its downloads unseen. Needs `npm ci` in player/mobile.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { readByGradle, refused } from "./gradle-switches.mjs";

const project = "player/mobile/node_modules/@capacitor/android/capacitor";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", project);

it("changes no check, and loads nothing but what it is known to", () => {
  // `build` and `.gradle` are what a build wrote.
  const files = readdirSync(root, { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => !/^(build|\.gradle)\//.test(f));
  assert.deepEqual(files.filter((f) => readByGradle(f) || /\.(jar|aar)$/.test(f)), ["build.gradle"]);
  // The publish lines run only when Capacitor's authors publish the package (CAP_PUBLISH).
  assert.deepEqual(refused(`${project}/build.gradle`, readFileSync(join(root, "build.gradle"), "utf8")), [
    "buildscript {",
    "classpath 'com.android.tools.build:gradle:8.13.0'",
    "classpath 'io.github.gradle-nexus:publish-plugin:1.3.0'",
    "apply plugin: 'com.android.library'",
    "apply plugin: 'io.github.gradle-nexus.publish-plugin'",
    "apply from: file('../scripts/publish-root.gradle')",
    "apply from: file('../scripts/publish-module.gradle')",
    "implementation fileTree(dir: 'libs', include: ['*.jar'])",
  ]);
});
