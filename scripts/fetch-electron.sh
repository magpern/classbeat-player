#!/usr/bin/env bash
# Fetches the Electron runtime of one package, in a step of its own, after `npm ci` (#1182). The
# electron package has no install script, so without this the first test that starts Electron
# downloads it, and a failed download shows up there as an unrelated error.
# Usage: scripts/fetch-electron.sh <package dir>
# It runs Electron's own install.js, pinned by the lockfile. install.js checks the archive against the
# SHA-256 list inside that package (checksums.json); the two variables that would replace the list
# with a downloaded one are removed here. Retries: scripts/retry-download.sh.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${1:?usage: fetch-electron.sh <package dir>}"
electron=node_modules/electron
[ -f "$electron/install.js" ] || { echo "::error::fetch-electron: no $PWD/$electron/install.js: run npm ci first" >&2; exit 1; }
unset electron_use_remote_checksums npm_config_electron_use_remote_checksums
# Relative path for require, so that Git Bash on Windows needs no path conversion.
# shellcheck disable=SC2016 # JavaScript template, not shell
file="$(node -p 'const v = require("./node_modules/electron/package.json").version; `electron-v${v}-${process.platform}-${process.arch}.zip`')"
bash "$here/retry-download.sh" "github.com $file" node "$electron/install.js"
# install.js can exit 0 without having installed anything (the process ends while a request is open).
if [ ! -f "$electron/path.txt" ] || [ ! -e "$electron/dist/$(cat "$electron/path.txt")" ]; then
  echo "::error::download failed: github.com $file: install.js ended without a runtime" >&2
  exit 1
fi
echo "Electron runtime ready: $file"
