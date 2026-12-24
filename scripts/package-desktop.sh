#!/usr/bin/env bash
# Packages an UNSIGNED, unnotarized build of the desktop app for the system it runs on: the
# pinned Electron runtime with the built app (player/app/dist) as its app folder, under the app's own
# name, as a .tar.gz.
# No signing, no secrets, no release. Expects `npm ci` and `npm run build` to have run in the app.
# PLAYER_VERSION, when it is set, is the version the package carries (a release's tag gives it); without it
# the package is a development build (player/app/packaging/version.ts, #1309).
# PLAYER_BACKEND_ORIGIN, when it is set, is the server's address the package carries (only a release's workflow
# sets it); without it the package has none, and one that is not valid makes no package (packaging/address.ts, #1335).
# Usage: package-desktop.sh <app-dir> <out-dir> <label>   (label names the file, e.g. linux)
set -euo pipefail

app="${1:?app dir}"
out="${2:?out dir}"
label="${3:?label}"

[ -f "$app/dist/main.cjs" ] || { echo "no $app/dist/main.cjs: run npm run build first" >&2; exit 1; }
[ -d "$app/node_modules/electron/dist" ] || { echo "no Electron runtime: run npm ci first" >&2; exit 1; }

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
pkg="$stage/classbeat-player-$label"
mkdir -p "$pkg"
cp -a "$app/node_modules/electron/dist/." "$pkg/"

if [ -d "$pkg/Electron.app" ]; then
  resources="$pkg/Electron.app/Contents/Resources/app"
else
  resources="$pkg/resources/app"
fi
mkdir -p "$resources"
cp -a "$app/dist/." "$resources/dist/"
# The bundle holds everything (the class schema is bundled in), so beside it the app folder needs only
# a manifest. name-package.ts writes it and replaces the framework's names (executable, macOS bundle
# and helpers, Windows version resource) with the app's own, so the app knows that it is packaged.
# player/app/packaging/check-package.ts starts the archive and checks that.
node "$app/packaging/name-package.ts" "$pkg"
# Then the app folder becomes one archive, and the framework's build settings are the strict ones.
node "$app/packaging/harden-package.ts" "$pkg"

mkdir -p "$out"
# Piped, because GNU tar on Windows reads "D:" in an output path as a remote host.
tar -cf - -C "$stage" "classbeat-player-$label" | gzip >"$out/classbeat-player-$label-unsigned.tar.gz"
ls -l "$out/classbeat-player-$label-unsigned.tar.gz"
