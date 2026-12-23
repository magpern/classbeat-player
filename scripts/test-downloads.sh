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

# The server answers the codes in $tmp/codes, one per request, then 200 with the bytes of $tmp/body. The code
# "hang" sends half of a body and then nothing more, "silent" sends nothing at all; both leave the connection open.
cat >"$tmp/server.mjs" <<'F'
import http from "node:http";
import fs from "node:fs";
const dir = process.argv[2];
http.createServer((req, res) => {
  fs.appendFileSync(`${dir}/requests`, req.url + "\n");
  const codes = fs.readFileSync(`${dir}/codes`, "utf8").split(/\s+/).filter(Boolean);
  const code = codes.shift();
  fs.writeFileSync(`${dir}/codes`, codes.join(" "));
  if (code === "silent") return;
  if (code === "hang") { res.writeHead(200, { "content-length": "1000" }); res.write("half"); return; }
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
get() { bash "$here/retry-download.sh" --data "example host, file f.bin" curl -fsS "$base/f.bin?sig=SECRET" >"$tmp/out" 2>"$tmp/err"; }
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

check "only the bytes a caller asked for are on stdout: without --data there are none" "" "$(serve; bash "$here/retry-download.sh" "w" curl -fsS "$base/f.bin" 2>/dev/null)"

# A download that hangs (#1194): ended after the limit, tried again, and named. Nothing it started is left.
hang() { SECONDS=0; DOWNLOAD_LIMIT=1 bash "$here/retry-download.sh" --data "example host, file f.bin" bash -c "curl -fsS '$base/f.bin?sig=SECRET'; echo late" >"$tmp/out" 2>"$tmp/err"; }
serve hang
hang
check "a download that hangs once is tried again and succeeds" "0 2" "$? $(requests)"
check "and its half answer is not in the data" "payloadlate" "$(tr -d '\n' <"$tmp/out")"
serve hang hang hang hang hang hang
hang
check "one that always hangs fails after 5 attempts" "1 5" "$? $(requests)"
check "within the time limit of each" "yes" "$([ "$SECONDS" -le 30 ] && echo yes || echo "no: ${SECONDS}s")"
has "and names the host and the file" "::error::download failed after 5 attempts: example host, file f.bin (no end after 1s)" "$tmp/err"
check "the command and what it started are ended" "0" "$(pgrep -fc "curl -fsS $base" || true)"
serve hang hang hang hang hang hang
SECONDS=0
DOWNLOAD_LIMIT=2 DOWNLOAD_TOTAL=3 bash "$here/retry-download.sh" "w" curl -fsS "$base/f.bin" 2>"$tmp/err"
check "all attempts together have a limit too" "1 2 yes" "$? $(requests) $([ "$SECONDS" -le 10 ] && echo yes || echo "no: ${SECONDS}s")"
# The limits are below every job's own, so that the message is written before the job is ended.
total=$(sed -n 's/^deadline=.*DOWNLOAD_TOTAL:-\([0-9]*\).*/\1/p' "$here/retry-download.sh")
shortest=$(sed -n 's/^    timeout-minutes: \([0-9]*\)$/\1/p' "$root/.github/workflows/release-player.yml" | sort -n | head -1)
check "the time for all attempts is less than the shortest job that downloads" "yes" "$([ "${total:-9999}" -lt "$((shortest * 60))" ] && echo yes || echo "no: ${total}s of ${shortest} min")"

# The output is shown while the command runs, whole lines only, and never a signed query.
mkfifo "$tmp/go"
bash "$here/retry-download.sh" "w" bash -c "printf 'first line\ngetting $base/f?sig=SEC'; read -r _ <'$tmp/go'; echo 'RET now'" 2>"$tmp/err" &
running=$!
for _ in $(seq 50); do grep -q 'first line' "$tmp/err" && break; sleep 0.1; done
has "the host and the file are named before the download" "downloading: w (attempt 1 of 5" "$tmp/err"
check "output is shown while the command runs, but no half line" "1 0" "$(grep -c 'first line' "$tmp/err") $(grep -c getting "$tmp/err")"
echo >"$tmp/go"
wait "$running"
check "then the rest, without the signed query" "0 1 0" "$? $(grep -c 'getting .*<redacted> now' "$tmp/err") $(grep -c -E 'SEC|RET' "$tmp/err")"

# --- fetch-electron.sh ---
pkg="$tmp/app"
mkdir -p "$pkg/node_modules/electron"
echo '{"version":"9.9.9"}' >"$pkg/node_modules/electron/package.json"
printf 'electron-archive' >"$tmp/zip"
sum=$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$tmp/zip")
# Stand-in for Electron's install.js: download, check the pinned SHA-256, write dist and path.txt.
cat >"$pkg/node_modules/electron/install.js" <<F
const fs = require("fs"), path = require("path"), crypto = require("crypto");
// Either variable, whatever its value, makes the real install.js take its checksums from the server (#1194).
for (const name of ["electron_use_remote_checksums", "npm_config_electron_use_remote_checksums"]) {
  if (name in process.env) { console.error("REMOTE CHECKSUMS: " + name); process.exit(1); }
}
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
for name in electron_use_remote_checksums npm_config_electron_use_remote_checksums; do
  serve
  export "$name=1"
  fetch_electron
  check "Electron: $name is cleared, so the pinned checksums are used" "0 0" "$? $(grep -c 'REMOTE CHECKSUMS' "$tmp/out")"
  unset "$name"
done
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
  for line in 'npm_config_fetch_retries: "4"' 'npm_config_fetch_timeout: "60000"' 'UV_HTTP_RETRIES: "5"' \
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
# The waits and the time limit are shortened here only; CI keeps npm's own waits (10 s growing to 60 s).
npm_ci() {
  rm -rf "$tmp/proj/node_modules" "$tmp/npm-cache"
  (cd "$tmp/proj" && npm_config_fetch_retries="$retries" npm_config_fetch_retry_mintimeout=10 npm_config_fetch_retry_maxtimeout=20 npm_config_fetch_timeout=1000 \
    npm_config_update_notifier=false npm ci --cache "$tmp/npm-cache" --registry "$base/" --no-audit --no-fund >"$tmp/out" 2>&1)
}
serve 504 429
npm_ci
check "npm ci: one 504 and one 429 are survived" "0 3" "$? $(requests)"
serve 429 429 429 429 429 429
npm_ci
check "npm ci: a lasting 429 fails after 5 attempts" "1 5" "$? $(requests)"
has "and names the host and the file" "$base/zz-dep/-/zz-dep-1.0.0.tgz" "$tmp/out"
serve silent
npm_ci
check "npm ci: a package host that does not answer is given up on, and the package fetched again" "0 2" "$? $(requests)"
serve silent silent silent silent silent silent
npm_ci
check "npm ci: one that never answers fails after 5 attempts" "1 5" "$? $(requests)"
has "and names the host and the file" "$base/zz-dep/-/zz-dep-1.0.0.tgz" "$tmp/out"
# npm does not try again when the answer stops half way: it fails after the limit and names the host.
serve hang
npm_ci
check "npm ci: a package that stops half way ends the step" "1" "$?"
has "and names the host" "${base#http://}" "$tmp/out"
printf 'other bytes' >"$tmp/body"
serve
npm_ci
check "npm ci refuses bytes that do not match the lockfile" "1" "$?"
has "with an integrity error" "EINTEGRITY" "$tmp/out"
exit "$fail"
