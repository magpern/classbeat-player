#!/usr/bin/env bash
# Checks the backend deploy files (issue #95) with placeholder secrets. No network, no real
# account, nothing is started: `docker compose config` only reads the files.
#   1. the compose file is valid
#   2. no secret value is in the file; every secret is a file mounted only where it is needed
#   3. the app connects as player_app, migrations and the purge as player_owner
#   4. one backend process, no published port but loopback, an internal database network
#   5. every setting the backend reads is passed to it (check-backend-settings.py)
#   6. the purge scheduler runs the purge entrypoint
# It first runs the tests of the two settings checks (backend_reads.py, docker/check-sign-in.py), which
# need python3 and openssl, and later runs check-sign-in.py in the built image.
# Without Docker the compose part is skipped locally and fails when CI=true.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { echo "ok: $1"; }
bad() {
  echo "FAIL: $1"
  fail=1
}

# --- the settings checks' own tests (issue #1305): a fake classbeat on loopback -----------------
python3 -I "$here/test-check-backend-settings.py" || bad "the reading of the backend's settings"
python3 -I "$here/test-check-sign-in.py" || bad "the check of the sign-in settings"

# --- placeholder secrets and settings ---------------------------------------------------------
mkdir "$tmp/secrets"
for name in postgres_password player_owner_password player_app_password player_smtp_password classbeat_client_secret; do
  echo "PLACEHOLDER-$name" >"$tmp/secrets/$name"
  chmod 0440 "$tmp/secrets/$name"
done
# The documented defaults (.env.example), with the secrets directory filled in.
sed -e "s|^PLAYER_SECRETS_DIR=.*|PLAYER_SECRETS_DIR=$tmp/secrets|" "$root/docker/.env.example" >"$tmp/env"

# --- 1 and 2: compose ------------------------------------------------------------------------
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  compose=(docker compose -f "$root/docker/compose.backend.yml" --env-file "$tmp/env")
  if "${compose[@]}" config >"$tmp/config.yml" 2>"$tmp/config.err"; then
    ok "docker compose config succeeds with placeholder secrets"
  else
    bad "docker compose config failed: $(head -c 400 "$tmp/config.err")"
  fi
  "${compose[@]}" config --format json >"$tmp/config.json" 2>/dev/null || true

  # A required setting left out must stop the file, not become an empty value: each on its own.
  for required in PLAYER_SECRETS_DIR PLAYER_SITE_ORIGIN; do
    grep -v "^$required=" "$tmp/env" >"$tmp/env.without"
    if docker compose -f "$root/docker/compose.backend.yml" --env-file "$tmp/env.without" config >/dev/null 2>&1; then
      bad "compose accepted a missing $required"
    else
      ok "compose refuses a missing $required"
    fi
  done

  # Every setting the backend reads is passed on, and its own loaders accept what compose gives them:
  # with and without mail and classbeat sign-in, and an incomplete sign-in refused (#1297).
  mkdir "$tmp/settings"
  python3 -I "$here/check-backend-settings.py" "$root" "$tmp/env" "$tmp/settings" || bad "the backend's settings"

  if ! python3 -I - "$tmp/config.json" <<'PY'; then
import json
import re
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
services = config["services"]
problems: list[str] = []


def need(condition: bool, text: str) -> None:
    if not condition:
        problems.append(text)


secret_name = re.compile(r"(PASSWORD|SECRET|TOKEN|KEY)$")
for name, service in services.items():
    for key, value in (service.get("environment") or {}).items():
        value = "" if value is None else str(value)
        need("PLACEHOLDER" not in value, f"{name}: {key} holds a secret value")
        # A setting that names a secret may only name a file, never hold one.
        if secret_name.search(key) and not key.endswith("_FILE"):
            need(value == "", f"{name}: {key} looks like a secret value")
        if key in ("PLAYER_SMTP_PASSWORD", "PLAYER_CLASSBEAT_CLIENT_SECRET"):
            problems.append(f"{name}: {key} is refused by the backend")
        if "://" in value and "@" in value:
            problems.append(f"{name}: {key} looks like an address with credentials")

# Every secret is a file.
for name, secret in config.get("secrets", {}).items():
    need("file" in secret and "environment" not in secret, f"secret {name} is not a file")


def mounted(service: str) -> set[str]:
    return {s["source"] if isinstance(s, dict) else s for s in services[service].get("secrets", [])}


need(
    mounted("backend")
    == {"player_app_password", "player_smtp_password", "classbeat_client_secret"},
    "backend secrets",
)
need(mounted("migrate") == {"player_owner_password"}, "migrate secrets")
need(mounted("purge") == {"player_owner_password"}, "purge secrets")
need(
    mounted("db") == {"postgres_password", "player_owner_password", "player_app_password"},
    "db secrets",
)

# The server runs as the app role (the entrypoint's `app` mode), the rest as the owner.
need(services["backend"]["command"] == ["app"], "backend command is not `app`")
need(services["migrate"]["command"] == ["migrate"], "migrate command is not `migrate`")
need(services["purge"]["entrypoint"] == ["purge-loop.sh"], "purge is not the scheduler")
need(services["purge"].get("ports") in (None, []), "purge publishes a port")

# One backend process.
backend = services["backend"]
need(
    (backend.get("deploy") or {}).get("replicas", 1) == 1 and "scale" not in backend,
    "backend is scaled",
)
need("--workers" not in json.dumps(backend), "backend has --workers")

# Ports: only the backend, only on loopback. The database has none and an internal network.
for name, service in services.items():
    if name != "backend":
        need(not service.get("ports"), f"{name} publishes a port")
for port in backend.get("ports", []):
    need(port.get("host_ip") == "127.0.0.1", "backend port is not on loopback")
need(config["networks"]["data"].get("internal") is True, "data network is not internal")
need(set(services["db"]["networks"]) == {"data"}, "db is not only on the internal network")
need(set(services["purge"]["networks"]) == {"data"}, "purge is not only on the internal network")

# The database starts as root and hands the init script its own copies (db-entrypoint.sh).
db = services["db"]
need(db["entrypoint"] == ["/bin/sh", "/usr/local/bin/db-entrypoint.sh"], "db entrypoint")
need(not db.get("user"), "db must start as root (the entrypoint reads the secrets)")
need("group_add" not in db, "db gets no extra group: it reads its secrets as root")
need(any(t.startswith("/run/dbinit:") for t in db.get("tmpfs", [])), "no /run/dbinit tmpfs")

# Hardening that the secret files' modes rely on.
for name in ("backend", "migrate", "purge"):
    service = services[name]
    need(str(service.get("user")) == "10001:10001", f"{name} does not run as 10001")
    need(service.get("read_only") is True, f"{name} is not read-only")
    need("10010" in [str(g) for g in service.get("group_add", [])], f"{name}: no group 10010")

if problems:
    print("\n".join("FAIL: " + p for p in problems))
    sys.exit(1)
print("ok: compose structure (secrets as files, roles, one process, ports, networks)")
PY
    fail=1
  fi
elif [ "${CI:-}" = "true" ]; then
  bad "docker compose is required in CI"
else
  echo "skip: docker compose not available, compose checks not run"
fi

# --- no secret value committed or built in ----------------------------------------------------
if grep -Eiv '^\s*#' "$root/docker/backend.Dockerfile" | grep -Eiq '(password|secret|token)'; then
  bad "backend.Dockerfile mentions a secret outside a comment"
else
  ok "the image holds no secret"
fi
if grep -Eq '^[A-Z_]*(PASSWORD|SECRET|TOKEN|KEY)=.+' "$root/docker/.env.example"; then
  bad ".env.example gives a value to a secret-like setting"
else
  ok ".env.example holds no secret value"
fi
for name in PLAYER_SITE_ORIGIN PLAYER_BACKEND_ORIGIN PLAYER_TRUSTED_PROXIES PLAYER_SECRETS_DIR; do
  if grep -q "^$name=" "$root/docker/.env.example"; then
    ok ".env.example has $name"
  else
    bad ".env.example lacks $name"
  fi
done

# --- the live WebSocket in the image (issue #185) ----------------------------------------------
# The size cap equals the app's own limit, read from the code, not typed twice.
want_cap="$(python3 -I -c '
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
match = re.search(r"^MESSAGE_MAX_BYTES: Final = (\d+(?: \* \d+)*)$", text, re.M)
print(eval(match.group(1), {"__builtins__": {}}) if match else "")
' "$root/backend/src/player_backend/live_limit_policy.py")"
if [ -z "$want_cap" ]; then
  bad "MESSAGE_MAX_BYTES not found in live_limit_policy.py"
elif grep -Eq -- "--ws-max-size $want_cap( |\\|\$)" "$root/docker/backend-entrypoint.sh" \
  && grep -Eq -- '--ws websockets( |\\|$)' "$root/docker/backend-entrypoint.sh"; then
  ok "the entrypoint caps WebSocket messages at the app limit ($want_cap) with --ws websockets"
else
  bad "the entrypoint lacks --ws websockets or --ws-max-size $want_cap"
fi
if grep -Eq '^COPY schema/live/v1 schema/live/v1$' "$root/docker/backend.Dockerfile"; then
  ok "the Dockerfile copies schema/live/v1"
else
  bad "the Dockerfile does not copy schema/live/v1"
fi
# The pages' build stage (issues #277, #387): pinned Node, and only the pages the backend serves.
# Every `COPY --from=web` line is compared with one exact list, so another directory of web/dist
# (or the whole of it) fails, and an image without one of them fails here before it is built.
got_web_copies="$(grep -E '^COPY --from=' "$root/docker/backend.Dockerfile" || true)"
want_web_copies='COPY --from=web /web/dist/control web/dist/control
COPY --from=web /web/dist/j web/dist/j
COPY --from=web /web/dist/site web/dist/site'
if [ "$got_web_copies" != "$want_web_copies" ]; then
  bad "the Dockerfile's COPY --from lines are not exactly web/dist/control, web/dist/j and web/dist/site: $(printf '%s' "$got_web_copies" | tr '\n' ' ')"
elif ! grep -Eq '^FROM node:[0-9]+[^ ]*@sha256:[0-9a-f]{64} AS web$' "$root/docker/backend.Dockerfile"; then
  bad "the Dockerfile's web stage is not a pinned Node image"
else
  ok "the Dockerfile builds the pages in a pinned Node stage and copies only web/dist/control, web/dist/j and web/dist/site"
fi
# The whole dockerignore is compared, in order, with one exact list (issues #289, #294, #298). In a
# dockerignore the later rule wins, so order matters: the catch-all `*` must come first (without it
# the whole context, including a local .env or secrets/, goes to the build), the `!` allow lines are
# exactly the paths the Dockerfile copies (a missing, extra or wider entry such as !schema/** or
# !web/ fails), and the **/ lines come after them, so **/tests still removes backend/src/tests.
# Comments and blank lines are skipped; CRLF and indentation are not trimmed, so they fail.
# The four player/ lines are the shared clock surface the play page imports (issue #404) and the flash
# scheduler the plain 2D screen imports (issue #604); no other player/ path may be admitted.
# web/tsconfig.json is in the list because the web stage copies it (the TypeScript build reads it).
di="$root/docker/backend.Dockerfile.dockerignore"
want_di="$(printf '%s\n' \
  '*' \
  '!backend/pyproject.toml' '!backend/uv.lock' '!backend/src' '!backend/db' \
  '!schema/python' '!schema/class-format' '!schema/live/v1' '!schema/generated/python' \
  '!docker/backend-entrypoint.sh' '!docker/purge-loop.sh' \
  '!web/package.json' '!web/package-lock.json' '!web/tsconfig.json' '!web/build.mjs' '!web/src' \
  '!player/app/src/core/clock/clock.ts' '!player/app/src/core/clock/plan.ts' '!player/app/src/core/clock/view.ts' \
  '!player/scene/model/src/flash-marks.ts' \
  '**/.venv' '**/__pycache__' '**/tests' '**/node_modules')"
# grep exits 1 for an empty file and 2 for a missing one; under pipefail that would end the script
# before it prints its message, so it is tolerated here and the comparison below fails explicitly.
got_di="$(grep -Ev '^[[:space:]]*(#|$)' "$di" 2>/dev/null || true)"
if [ ! -f "$di" ]; then
  bad "backend.Dockerfile.dockerignore is missing"
elif [ "$got_di" = "$want_di" ]; then
  ok "backend.Dockerfile.dockerignore holds exactly the expected rules, in order"
else
  bad "backend.Dockerfile.dockerignore differs from the expected rules (< expected, > actual): $(diff <(printf '%s\n' "$want_di") <(printf '%s\n' "$got_di") | grep '^[<>]' | tr '\n' ' ')"
fi
if grep -Eq '^!schema/live/v1$' "$root/docker/backend.Dockerfile.dockerignore"; then
  ok "the Dockerfile's dockerignore lets schema/live/v1 into the build"
else
  bad "backend.Dockerfile.dockerignore does not allow schema/live/v1"
fi
# The generated site API models (issue #287): copied to where the backend loads them from.
if grep -Eq '^COPY schema/generated/python schema/generated/python$' "$root/docker/backend.Dockerfile"; then
  ok "the Dockerfile copies schema/generated/python"
else
  bad "the Dockerfile does not copy schema/generated/python"
fi
if grep -Eq '^!schema/generated/python$' "$root/docker/backend.Dockerfile.dockerignore"; then
  ok "the Dockerfile's dockerignore lets schema/generated/python into the build"
else
  bad "backend.Dockerfile.dockerignore does not allow schema/generated/python"
fi
if grep -Eq '^!schema/generated/?(\*)?$' "$root/docker/backend.Dockerfile.dockerignore"; then
  bad "backend.Dockerfile.dockerignore admits more of schema/generated than python/"
fi
# The player/ files the web stage copies (issues #404, #604): exactly four, each named, in two COPY lines
# (the three clock files the play page imports, and the flash scheduler the plain 2D screen imports).
# The dockerignore (compared exactly above) admits exactly those four and no other player/ path.
# `player_lists_exact` takes a Dockerfile and a dockerignore and succeeds only for that exact list, so
# it is also run on copies with a fifth player/ file added, which it must reject.
want_clock_copy='COPY player/app/src/core/clock/clock.ts player/app/src/core/clock/plan.ts player/app/src/core/clock/view.ts /player/app/src/core/clock/'
want_flash_copy='COPY player/scene/model/src/flash-marks.ts /player/scene/model/src/'
player_lists_exact() {
  [ "$(grep -Ec '^COPY player/' "$1")" = 2 ] \
    && grep -Fxq "$want_clock_copy" "$1" && grep -Fxq "$want_flash_copy" "$1" \
    && [ "$(grep -Ec '^!player/' "$2")" = 4 ] \
    && [ "$(grep -Ec '^!player/(app/src/core/clock/(clock|plan|view)|scene/model/src/flash-marks)\.ts$' "$2")" = 4 ]
}
if player_lists_exact "$root/docker/backend.Dockerfile" "$di"; then
  ok "the Dockerfile and dockerignore name exactly the four player/ files (three clock files, flash-marks.ts)"
else
  bad "the Dockerfile and dockerignore do not name exactly the four player/ files"
fi
cp "$root/docker/backend.Dockerfile" "$tmp/Dockerfile.five"
printf 'COPY player/app/src/core/other.ts /player/app/src/core/\n' >>"$tmp/Dockerfile.five"
cp "$di" "$tmp/dockerignore.five"
printf '!player/app/src/core/other.ts\n' >>"$tmp/dockerignore.five"
if player_lists_exact "$tmp/Dockerfile.five" "$tmp/dockerignore.five"; then
  bad "a fifth player/ file in the Dockerfile and dockerignore was accepted"
else
  ok "a fifth player/ file in the Dockerfile and dockerignore is rejected"
fi
cp "$root/docker/backend.Dockerfile" "$tmp/Dockerfile.dir"
sed -i 's|^COPY player/scene/model/src/flash-marks.ts .*|COPY player/scene/model/src /player/scene/model/src/|' "$tmp/Dockerfile.dir"
if player_lists_exact "$tmp/Dockerfile.dir" "$di"; then
  bad "a directory COPY in place of flash-marks.ts was accepted"
else
  ok "a directory COPY in place of flash-marks.ts is rejected"
fi
# The built image holds the schemas where the backend reads them, and the backend loads them.
# Needs a Docker daemon and the network an image build already uses (base images, PyPI, npm). A build is tried once,
# is ended after 150 seconds, and shows its steps while it runs, so one that hangs names what it waited for (#1194).
# shellcheck source=scripts/watched-run.sh
. "$here/watched-run.sh"
image_build() { # image_build <log> <docker build arguments...>
  local log="$1" status=0
  shift
  watched_run 150 "$log" "$log" docker build --progress=plain "$@" || status=$?
  if [ "$status" -eq 124 ]; then
    echo "::error::docker build did not end in 150 s (Docker Hub, PyPI or npm); its last step: $(grep -E '^#[0-9]+ ' "$log" | tail -n 1 | redact)" >&2
  fi
  return "$status"
}
if docker info >/dev/null 2>&1; then
  image="player-backend-test:$$"
  # The build context holds exactly the four named files of player/: another file of the same
  # directories (apply.ts) is not in it. The web stage is built alone and its /player listed.
  if image_build "$tmp/web.log" -f "$root/docker/backend.Dockerfile" --target web -t "$image-web" "$root"; then
    got_player="$(docker run --rm --entrypoint sh "$image-web" -c 'find /player -type f | sort' 2>&1 || true)"
    want_player='/player/app/src/core/clock/clock.ts
/player/app/src/core/clock/plan.ts
/player/app/src/core/clock/view.ts
/player/scene/model/src/flash-marks.ts'
    if [ "$got_player" = "$want_player" ]; then
      ok "the web stage holds exactly the four named files of player/ (apply.ts is not in the context)"
    else
      bad "the web stage's /player is not exactly the four named files: $(printf '%s' "$got_player" | tr '\n' ' ')"
    fi
    # What the site's build wrote, for the check of the final image below (issue #1298).
    built_site="$(docker run --rm --entrypoint sh "$image-web" -c 'cd /web/dist/site && find . -type f | cut -c3- | sort')"
    # And the addresses the site itself has, from its own table (web/src/site/core/routes.ts).
    site_addresses="$(docker run --rm --entrypoint node "$image-web" --input-type=module \
      -e 'console.log((await import("/web/src/site/core/routes.ts")).ADDRESSES.join("\n"))')"
    docker rmi -f "$image-web" >/dev/null 2>&1 || true
  else
    bad "the web stage did not build: $(tail -c 400 "$tmp/web.log")"
  fi
  if image_build "$tmp/build.log" -f "$root/docker/backend.Dockerfile" -t "$image" "$root"; then
    if docker run --rm --entrypoint python "$image" -I -c '
from player_backend.live import schemas
assert (schemas.SCHEMA_DIR / "routing.json").is_file(), schemas.SCHEMA_DIR
assert schemas.routes(), "no routes"
assert schemas.valid("hello.schema.json", {}) in (True, False)
' >"$tmp/run.log" 2>&1; then
      ok "the image has schema/live/v1/routing.json where the backend reads it"
    else
      bad "the image cannot load the live schemas: $(head -c 400 "$tmp/run.log")"
    fi
    # The owner's check of the sign-in settings (issue #1305) starts in the image, as the runbook runs
    # it, from its standard input. With no settings and no network it must say so and end with 2.
    status=0
    docker run --rm -i --network none --entrypoint python "$image" -I - \
      <"$root/docker/check-sign-in.py" >"$tmp/run.log" 2>&1 || status=$?
    if [ "$status" = 2 ] && grep -q '^not checked: PLAYER_CLASSBEAT_ISSUER is not set' "$tmp/run.log"; then
      ok "the image runs docker/check-sign-in.py"
    else
      bad "the image does not run docker/check-sign-in.py ($status): $(head -c 400 "$tmp/run.log")"
    fi
    # The generated models (issue #287): present where the backend's GENERATED_DIR resolves.
    if docker run --rm --entrypoint python "$image" -I -c '
from pathlib import Path

generated = Path("/srv/classbeat-player/schema/generated/python")
assert (generated / "site_api_me.py").is_file(), sorted(p.name for p in generated.glob("*"))
' >"$tmp/run.log" 2>&1; then
      ok "the image has schema/generated/python/site_api_me.py where the backend loads it"
    else
      bad "the image lacks the generated models: $(head -c 400 "$tmp/run.log")"
    fi
    # The companion page (issue #277): the image holds the built page where the backend reads it,
    # and GET /control answers 200 with the /control headers. The app is called as an ASGI
    # application (no lifespan, so no database and no socket). GET, not HEAD: HEAD is a 405.
    if docker run --rm --entrypoint python \
      -e PLAYER_DATABASE_URL=postgresql://player_app:x@db/player \
      -e PLAYER_SITE_ORIGIN=https://player.example.com \
      "$image" -I -c '
import asyncio

from player_backend.app import create_app
from player_backend.control_page import CONTROL_DIR
from player_backend.settings import Settings

assert str(CONTROL_DIR) == "/srv/classbeat-player/web/dist/control", CONTROL_DIR
assert (CONTROL_DIR / "index.html").is_file(), "no built page"
app = create_app(Settings.from_env(), live_recheck=None)
sent = []


async def receive():
    return {"type": "http.request", "body": b"", "more_body": False}


async def send(message):
    sent.append(message)


scope = {
    "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET",
    "scheme": "http", "path": "/control", "raw_path": b"/control", "query_string": b"",
    "headers": [(b"host", b"player.example.com")], "client": ("127.0.0.1", 1),
    "server": ("player.example.com", 80), "root_path": "",
}
asyncio.run(app(scope, receive, send))
start = next(m for m in sent if m["type"] == "http.response.start")
headers = {k.decode().lower(): v.decode() for k, v in start["headers"]}
body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
assert start["status"] == 200, start["status"]
assert headers["content-type"].startswith("text/html"), headers["content-type"]
assert b"<html" in body.lower(), "not the page"
csp = headers["content-security-policy"]
assert "default-src '"'"'none'"'"'" in csp and "frame-ancestors '"'"'none'"'"'" in csp, csp
assert headers["referrer-policy"] == "no-referrer"
assert headers["x-content-type-options"] == "nosniff"
assert headers["x-frame-options"] == "DENY"
assert headers["cache-control"] == "no-store"
' >"$tmp/control.log" 2>&1; then
      ok "the image serves GET /control: 200 with the CSP, no-referrer, nosniff, DENY and no-store"
    else
      bad "the image does not serve /control as expected: $(tail -c 400 "$tmp/control.log")"
    fi
    # The rider page (issue #387): the image holds web/dist/j with its index.html and assets, and
    # web/dist holds exactly control, j and site, nothing else.
    if docker run --rm --entrypoint python "$image" -I -c '
from pathlib import Path

from player_backend.control_page import RIDER_DIR

dist = Path("/srv/classbeat-player/web/dist")
assert str(RIDER_DIR) == str(dist / "j"), RIDER_DIR
assert (RIDER_DIR / "index.html").is_file(), "no rider page"
assert any(p.suffix == ".js" for p in RIDER_DIR.iterdir()), "no rider script"
names = sorted(p.name for p in dist.iterdir())
assert names == ["control", "j", "site"], names
' >"$tmp/rider.log" 2>&1; then
      ok "the image holds web/dist/j (index.html and assets) and web/dist holds only control, j and site"
    else
      bad "the image lacks the rider page or holds more of web/dist: $(tail -c 400 "$tmp/rider.log")"
    fi
    # The website and /play (issue #1298): in the image, the site's own table of addresses is the
    # backend's, and each answers its page with the site's headers, and so does every file those pages load (found by reading them) and
    # every file the web stage built (backend/tests/sitewalk.py). Then the same with the
    # player page's fonts hidden, which must fail and name one.
    site_walk() { # site_walk <log> [docker run arguments...]
      local log="$1"
      shift
      docker run --rm --entrypoint python \
        -e PLAYER_DATABASE_URL=postgresql://player_app:x@db/player \
        -e PLAYER_SITE_ORIGIN=https://player.example.com -e PLAYER_LOG_LEVEL=ERROR \
        -v "$root/backend/tests/sitewalk.py:/check/sitewalk.py:ro" \
        "$@" "$image" -I /check/sitewalk.py "${site_addresses:-}" "${built_site:-}" >"$log" 2>&1
    }
    if site_walk "$tmp/site.log"; then
      ok "the image serves the website and /play whole: $(tail -n 1 "$tmp/site.log")"
    else
      bad "the image does not serve the website whole: $(tail -c 800 "$tmp/site.log")"
    fi
    if site_walk "$tmp/site.log" --tmpfs /srv/classbeat-player/web/dist/site/play/fonts; then
      bad "an image without the player page's fonts passes the website check"
    elif grep -Eq '^/play/fonts/[a-z0-9-]+\.woff2: 404$' "$tmp/site.log"; then
      ok "an image without the player page's fonts is rejected"
    else
      bad "the website check failed for another reason: $(tail -c 400 "$tmp/site.log")"
    fi
  else
    bad "the backend image did not build: $(tail -c 400 "$tmp/build.log")"
  fi
  docker rmi -f "$image" >/dev/null 2>&1 || true
elif [ "${CI:-}" = "true" ]; then
  bad "a Docker daemon is required in CI to build the backend image"
else
  echo "skip: no Docker daemon, the image content check was not run"
fi

# --- the entrypoint's roles: a stand-in `python` shows the environment it would get -------------
mkdir "$tmp/bin" "$tmp/mount"
cat >"$tmp/bin/python" <<'EOF'
#!/bin/sh
# The entrypoint's own `python -I -c` runs for real; anything else only reports.
if [ "${1:-}" = "-I" ]; then exec python3 "$@"; fi
echo "ARGS=$*"
echo "APP=${PLAYER_DATABASE_URL-unset}"
echo "OWNER=${PLAYER_DATABASE_OWNER_URL-unset}"
EOF
cat >"$tmp/bin/uvicorn" <<'EOF'
#!/bin/sh
echo "ARGS=uvicorn $*"
echo "APP=${PLAYER_DATABASE_URL-unset}"
echo "OWNER=${PLAYER_DATABASE_OWNER_URL-unset}"
EOF
chmod +x "$tmp/bin/python" "$tmp/bin/uvicorn"
printf 'p@ss/w:rd#1\n' >"$tmp/mount/player_app_password"
printf 'own er%%pw\n' >"$tmp/mount/player_owner_password"

run_entry() {
  PATH="$tmp/bin:$PATH" PLAYER_SECRETS_MOUNT="$tmp/mount" PLAYER_DB_HOST=db PLAYER_DB_NAME=player \
    PLAYER_DATABASE_URL=stale PLAYER_DATABASE_OWNER_URL=stale \
    sh "$root/docker/backend-entrypoint.sh" "$@"
}
check_out() { # check_out <name> <expected text> <output>
  if printf '%s\n' "$3" | grep -qxF -- "$2"; then ok "$1"; else bad "$1 (wanted: $2; got: $3)"; fi
}

out="$(run_entry app)"
check_out "app connects as player_app, password escaped" \
  "APP=postgresql://player_app:p%40ss%2Fw%3Ard%231@db/player" "$out"
check_out "app has no owner address" "OWNER=unset" "$out"
check_out "app is one uvicorn process" \
  "ARGS=uvicorn --factory player_backend.app:app_from_env --host 0.0.0.0 --port 8000 --no-access-log --no-proxy-headers --ws websockets --ws-max-size 16384" "$out"
out="$(run_entry purge)"
check_out "purge connects as player_owner" "OWNER=postgresql://player_owner:own%20er%25pw@db/player" "$out"
check_out "purge has no app address" "APP=unset" "$out"
check_out "purge runs the admin purge command" "ARGS=-m player_backend.admin purge" "$out"
out="$(run_entry migrate)"
check_out "migrate connects as player_owner" "OWNER=postgresql://player_owner:own%20er%25pw@db/player" "$out"
out="$(run_entry admin allowlist add a@b.c)"
check_out "admin runs as player_owner" "ARGS=-m player_backend.admin allowlist add a@b.c" "$out"
if run_entry nonsense >/dev/null 2>&1; then bad "an unknown mode started"; else ok "an unknown mode is refused"; fi
# One password on both sides (the entrypoint's and psql's, in set-role-password.sh), CRLF or LF.
printf 'crlf-pw\r\n' >"$tmp/mount/player_app_password"
out="$(run_entry app)"
check_out "a CRLF password file gives the same password as LF" "APP=postgresql://player_app:crlf-pw@db/player" "$out"
rule="1{s/\\r\$//;p;q}"
if [ "$(sed -n "$rule" "$tmp/mount/player_app_password")" = "crlf-pw" ] \
  && grep -qF -- "sed -n '1{s/\\\\r\\$//;p;q}'" "$root/docker/postgres/set-role-password.sh"; then
  ok "set-role-password.sh strips CRLF by the same rule"
else
  bad "set-role-password.sh does not strip CRLF like the entrypoint"
fi
if sh "$root/docker/postgres/set-role-password.sh" postgres /dev/null >/dev/null 2>&1; then
  bad "set-role-password.sh accepted another role"
else
  ok "set-role-password.sh refuses another role"
fi
: >"$tmp/mount/player_app_password"
if run_entry app >/dev/null 2>&1; then bad "an empty password file started the app"; else ok "an empty password file is refused"; fi

# A real, readable password file whose NAME holds a newline must be refused by the name guard
# (not by a missing file), and psql must never run. A stub psql leaves a marker if it does.
nlfile="$tmp/pw"$'\n'"file"
printf 'good-pw\n' >"$nlfile"
cat >"$tmp/bin/psql" <<EOF
#!/bin/sh
touch "$tmp/psql-ran"
EOF
chmod +x "$tmp/bin/psql"
rc=0
err="$(PATH="$tmp/bin:$PATH" POSTGRES_USER=u POSTGRES_DB=d sh "$root/docker/postgres/set-role-password.sh" player_app "$nlfile" 2>&1 >/dev/null)" || rc=$?
if [ "$rc" -eq 2 ] && [ "$err" = "set-role-password: bad file name" ] && [ ! -e "$tmp/psql-ran" ]; then
  ok "set-role-password.sh refuses a file name with a newline, without running psql"
else
  bad "set-role-password.sh did not refuse a file name with a newline (exit $rc, stderr: $err)"
fi

# --- the db files: healthcheck over TCP, the data directory from $PGDATA -----------------------
if grep -Eq 'pg_isready .*-h 127\.0\.0\.1' "$root/docker/compose.backend.yml"; then
  ok "the db healthcheck checks over TCP (not the init server's socket)"
else
  bad "the db healthcheck does not use -h 127.0.0.1"
fi
# shellcheck disable=SC2016 # the text searched for is literal shell source
if grep -v '^#' "$root/docker/postgres/db-entrypoint.sh" | grep -q '\${PGDATA:-/var/lib/postgresql/data}' \
  && ! grep -v '^#' "$root/docker/postgres/db-entrypoint.sh" | sed 's|\${PGDATA:-/var/lib/postgresql/data}||' | grep -q '/var/lib/postgresql/data'; then
  ok "db-entrypoint.sh takes the data directory from PGDATA, with the image default"
else
  bad "db-entrypoint.sh hard-codes the data directory"
fi

# --- the scheduler -----------------------------------------------------------------------------
cat >"$tmp/entry" <<'EOF'
#!/bin/sh
echo "entry called: $*"
EOF
chmod +x "$tmp/entry"
out="$(PLAYER_PURGE_ONCE=1 PLAYER_PURGE_ENTRYPOINT="$tmp/entry" sh "$root/docker/purge-loop.sh")"
check_out "the scheduler runs the purge entrypoint" "entry called: purge" "$out"
printf '#!/bin/sh\nexit 1\n' >"$tmp/entry"
if out="$(PLAYER_PURGE_ONCE=1 PLAYER_PURGE_ENTRYPOINT="$tmp/entry" sh "$root/docker/purge-loop.sh" 2>&1)"; then
  check_out "a failed purge is logged and not fatal" "purge-loop: purge FAILED, trying again next hour" "$out"
else
  bad "a failed purge stopped the scheduler"
fi
if PLAYER_PURGE_MINUTE=60 sh "$root/docker/purge-loop.sh" >/dev/null 2>&1; then
  bad "minute 60 accepted"
else
  ok "minute 60 refused"
fi

if [ "$fail" -ne 0 ]; then
  echo "test-backend-deploy: FAILED"
  exit 1
fi
echo "test-backend-deploy: ok"
