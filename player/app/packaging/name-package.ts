// Gives an unpacked framework runtime the app's names (packaging/names.ts) and version
// (packaging/version.ts: PLAYER_VERSION, or a development build without it), and writes the app's
// manifest, with the server's address where one is given (packaging/address.ts: PLAYER_BACKEND_ORIGIN), and in the Linux package what Ubuntu needs (packaging/ubuntu.ts). scripts/package-desktop.sh runs it on the folder it is about to archive; it works on the
// files of any of the three systems, whichever it runs on. Nothing is signed here.
// Usage: node packaging/name-package.ts <package folder>
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import { ADDRESS_SETTING, addressFor } from "./address.ts";
import { APP_NAME, FRAMEWORK_NAME, helperPlist, HELPERS, mainPlist, manifest, plistWith, windowsStrings } from "./names.ts";
import type { PlistStrings } from "./names.ts";
import { UBUNTU_FILE, UBUNTU_TEXT } from "./ubuntu.ts";
import { askedFor, VERSION_SETTING } from "./version.ts";

const version = askedFor(process.env[VERSION_SETTING]);
const address = addressFor(process.env[ADDRESS_SETTING]);

function setPlist(file: string, strings: PlistStrings): void {
  writeFileSync(file, plistWith(readFileSync(file, "utf8"), strings));
}

function nameMac(root: string): string {
  const app = join(root, `${APP_NAME}.app`);
  renameSync(join(root, `${FRAMEWORK_NAME}.app`), app);
  const contents = join(app, "Contents");
  renameSync(join(contents, "MacOS", FRAMEWORK_NAME), join(contents, "MacOS", APP_NAME));
  setPlist(join(contents, "Info.plist"), mainPlist(version));
  for (const h of HELPERS) {
    const helper = join(contents, "Frameworks", `${APP_NAME} Helper${h}.app`);
    renameSync(join(contents, "Frameworks", `${FRAMEWORK_NAME} Helper${h}.app`), helper);
    renameSync(join(helper, "Contents", "MacOS", `${FRAMEWORK_NAME} Helper${h}`), join(helper, "Contents", "MacOS", `${APP_NAME} Helper${h}`));
    setPlist(join(helper, "Contents", "Info.plist"), helperPlist(h));
  }
  return join(contents, "Resources");
}

function nameWindows(root: string): string {
  const exe = NtExecutable.from(readFileSync(join(root, "electron.exe")));
  const resources = NtExecutableResource.from(exe);
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (versions.length !== 1) throw new Error(`electron.exe has ${versions.length} version resources`);
  const info = versions[0]!;
  info.setFileVersion(version.numbers);
  info.setProductVersion(version.numbers);
  // After the two above, which write the version strings in their own form.
  for (const lang of info.getAllLanguagesForStringValues()) info.setStringValues(lang, { ...windowsStrings(version) });
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  writeFileSync(join(root, `${APP_NAME}.exe`), Buffer.from(exe.generate()), { mode: 0o755 });
  rmSync(join(root, "electron.exe"));
  return join(root, "resources");
}

function nameLinux(root: string): string {
  renameSync(join(root, "electron"), join(root, APP_NAME));
  writeFileSync(join(root, UBUNTU_FILE), UBUNTU_TEXT);
  return join(root, "resources");
}

const root = process.argv[2];
if (root === undefined) throw new Error("usage: name-package.ts <package folder>");
const resources = existsSync(join(root, `${FRAMEWORK_NAME}.app`)) ? nameMac(root) : existsSync(join(root, "electron.exe")) ? nameWindows(root) : nameLinux(root);
// The framework's own start page, which opens any app it is given: not part of the product.
rmSync(join(resources, "default_app.asar"));
if (!existsSync(join(resources, "app", "dist", "main.cjs"))) throw new Error("the package has no app in it");
writeFileSync(join(resources, "app", "package.json"), manifest(version, address));
