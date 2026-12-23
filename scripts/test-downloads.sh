#!/usr/bin/env bash
# Tests the download steps (#1182): scripts/retry-download.sh, scripts/fetch-electron.sh and npm's
# retries, against a fake server on 127.0.0.1 that answers 504 or 429. No network, no real package:
# the Electron package is a stand-in whose install.js downloads and checks as the real one does.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
tmp=$(mktemp -d)
server=""
trap '[ -z "$server" ] || kill "$server" 2>/dev/null; rm -rf "$tmp"' EXIT
fail=0
export DOWNLOAD_WAIT_UNIT=0
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY npm_config_proxy npm_config_https_proxy
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$2] got [$3]" >&2; fail=1; fi; }
has() { if grep -Fq -- "$2" "$3"; then echo "ok   $1"; else echo "FAIL $1: no [$2] in:" >&2; cat "$3" >&2; fail=1; fi; }

# The server answers the codes in $tmp/codes, one per request, then 200 with the bytes of $tmp/body.
cat >"$tmp/server.mjs" <<'F'
import http from "node:http";
import fs from "node:fs";
const dir = process.argv[2];
http.createServer((req, res) => {
  fs.appendFileSync(`${dir}/requests`, req.url + "\n");
  const codes = fs.readFileSync(`${dir}/codes`, "utf8").split(/\s+/).filter(Boolean);
  const code = codes.shift();
  fs.writeFileSync(`${dir}/codes`, codes.join(" "));
  if (code) { res.writeHead(Number(code)); res.end(); return; }
  res.end(fs.readFileSync(`${dir}/body`));
}).listen(0, "127.0.0.1", function () { fs.writeFileSync(`${dir}/port`, String(this.address().port)); });
F
echo "" >"$tmp/codes"
node "$tmp/server.mjs" "$tmp" &
server=$!
for _ in $(seq 50); do [ -s "$tmp/port" ] && break; sleep 0.1; done
base="http://127.0.0.1:$(cat "$tmp/port")"
serve() { echo "$*" >"$tmp/codes"; : >"$tmp/requests"; }
requests() { wc -l <"$tmp/requests" | tr -d ' '; }

# --- retry-download.sh (apt, sdkmanager, pods, git and gh reads all go through it) ---
printf 'payload' >"$tmp/body"
get() { bash "$here/retry-download.sh" "example host, file f.bin" curl -fsS "$base/f.bin?sig=SECRET" >"$tmp/out" 2>"$tmp/err"; }
serve 504 429
get
check "one 504 and one 429: the download succeeds" "0 3" "$? $(requests)"
check "stdout holds only the downloaded bytes" "payload" "$(cat "$tmp/out")"
serve 429 429 429 429 429 429
get
check "a lasting outage fails after 5 attempts" "1 5" "$? $(requests)"
has "and names the host and the file" "::error::download failed after 5 attempts: example host, file f.bin" "$tmp/err"
bash "$here/retry-download.sh" "w" sh -c "echo 'Response code 504 for $base/a/f.zip?sig=SECRET' >&2; exit 1" 2>"$tmp/err"
has "the last address is named without its query" "(last address: $base/a/f.zip)" "$tmp/err"
check "a signed query never reaches the output" "0" "$(grep -c SECRET "$tmp/err" || true)"

# --- fetch-electron.sh ---
pkg="$tmp/app"
mkdir -p "$pkg/node_modules/electron"
echo '{"version":"9.9.9"}' >"$pkg/node_modules/electron/package.json"
printf 'electron-archive' >"$tmp/zip"
sum=$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$tmp/zip")
# Stand-in for Electron's install.js: download, check the pinned SHA-256, write dist and path.txt.
cat >"$pkg/node_modules/electron/install.js" <<F
const fs = require("fs"), path = require("path"), crypto = require("crypto");
fetch("$base/v9.9.9/electron.zip").then(async (r) => {
  if (!r.ok) throw new Error(\`Response code \${r.status} (\${r.statusText}) for \${r.url}\`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== "$sum")
    throw new Error('Generated checksum for "electron.zip" did not match expected checksum.');
  fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "dist", "electron"), bytes);
  fs.writeFileSync(path.join(__dirname, "path.txt"), "electron");
}).catch((e) => { console.error(e.stack); process.exit(1); });
F
fetch_electron() { rm -rf "$pkg/node_modules/electron/dist" "$pkg/node_modules/electron/path.txt"; bash "$here/fetch-electron.sh" "$pkg" >"$tmp/out" 2>&1; }
cp "$tmp/zip" "$tmp/body"
serve 504 429
fetch_electron
check "Electron: one 504 and one 429 are survived" "0 3" "$? $(requests)"
serve 504 504 504 504 504 504
fetch_electron
check "Electron: a lasting 504 fails the fetch step" "1 5" "$? $(requests)"
has "the message names the file" "::error::download failed after 5 attempts: github.com electron-v9.9.9-" "$tmp/out"
has "and the address" "(last address: $base/v9.9.9/electron.zip)" "$tmp/out"
printf 'not-the-archive' >"$tmp/body"
serve
fetch_electron
check "a wrong archive is refused at once, not retried" "1 1" "$? $(requests)"
has "and says it was the checksum" "failed its checksum" "$tmp/out"
check "nothing was installed from it" "no" "$([ -e "$pkg/node_modules/electron/path.txt" ] && echo yes || echo no)"
echo 'process.exit(0);' >"$pkg/node_modules/electron/install.js"
fetch_electron
check "an install.js that ends without a runtime fails" "1" "$?"
has "with a message" "install.js ended without a runtime" "$tmp/out"

# --- npm: the workflows' retry setting, on the real npm ---
retries=$(sed -n 's/^  npm_config_fetch_retries: "\([0-9]*\)"$/\1/p' "$root/.github/workflows/ci.yml")
check "ci.yml sets npm's retries" "4" "$retries"
for wf in ci.yml release-player.yml; do
  for line in 'npm_config_fetch_retries: "4"' 'UV_HTTP_RETRIES: "5"' \
    '-Dorg.gradle.internal.repository.max.tentatives=6' '-Dorg.gradle.internal.repository.initial.backoff=2000'; do
    has "$wf: $line" "$line" "$root/.github/workflows/$wf"
  done
done
mkdir -p "$tmp/dep" "$tmp/proj"
echo '{"name":"zz-dep","version":"1.0.0"}' >"$tmp/dep/package.json"
(cd "$tmp/dep" && npm pack --silent >/dev/null)
cp "$tmp/dep/zz-dep-1.0.0.tgz" "$tmp/body"
integrity=$(node -e 'console.log("sha512-" + require("crypto").createHash("sha512").update(require("fs").readFileSync(process.argv[1])).digest("base64"))' "$tmp/body")
echo '{"name":"p","version":"1.0.0","dependencies":{"zz-dep":"1.0.0"}}' >"$tmp/proj/package.json"
cat >"$tmp/proj/package-lock.json" <<F
{"name":"p","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{
"":{"name":"p","version":"1.0.0","dependencies":{"zz-dep":"1.0.0"}},
"node_modules/zz-dep":{"version":"1.0.0","resolved":"$base/zz-dep/-/zz-dep-1.0.0.tgz","integrity":"$integrity"}}}
F
# The waits are shortened here only; CI keeps npm's own (10 s growing to 60 s).
npm_ci() {
  rm -rf "$tmp/proj/node_modules" "$tmp/npm-cache"
  (cd "$tmp/proj" && npm_config_fetch_retries="$retries" npm_config_fetch_retry_mintimeout=10 npm_config_fetch_retry_maxtimeout=20 \
    npm_config_update_notifier=false npm ci --cache "$tmp/npm-cache" --registry "$base/" --no-audit --no-fund >"$tmp/out" 2>&1)
}
serve 504 429
npm_ci
check "npm ci: one 504 and one 429 are survived" "0 3" "$? $(requests)"
serve 429 429 429 429 429 429
npm_ci
check "npm ci: a lasting 429 fails after 5 attempts" "1 5" "$? $(requests)"
has "and names the host and the file" "$base/zz-dep/-/zz-dep-1.0.0.tgz" "$tmp/out"
printf 'other bytes' >"$tmp/body"
serve
npm_ci
check "npm ci refuses bytes that do not match the lockfile" "1" "$?"
has "with an integrity error" "EINTEGRITY" "$tmp/out"
exit "$fail"
