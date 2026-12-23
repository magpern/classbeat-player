// Guards player/mobile/android/gradle/verification-metadata.xml (#1194): Gradle checks every library and plugin of the
// Android build against it, and nothing in the repository switches that off. That the list is complete is shown by
// the build, which refuses a library that is not in it. No network; reads the working tree only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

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
it("is not switched off or rewritten by any workflow, script or build file", () => {
  const switches = "--dependency-verification|dependency\\.verification|disableDependencyVerification|--write-verification-metadata|gradlew.* -[FM]\\b";
  const grep = ["-C", repo, "grep", "-nE", "--untracked", "-e", switches, "--", ":!docs", ":!*.md", `:!${file}`, ":!scripts/test-verification-metadata.mjs"];
  let found = "";
  try {
    found = execFileSync("git", grep, { encoding: "utf8" });
  } catch (e) {
    assert.equal(e.status, 1, e.message); // 1: no match
  }
  assert.equal(found, "");
});
