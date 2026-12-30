# Runbook: run the backend on one server

Files: `docker/compose.backend.yml`, `docker/.env.example`, `docker/backend.Dockerfile`,
`docker/backend-entrypoint.sh`, `docker/purge-loop.sh`, `docker/check-sign-in.py`,
`docker/postgres/20-passwords.sh`.
Design: [ADR 0002](../adr/0002-accounts-sign-in-pairing-and-tokens.md), sections 9 and 11. The
agents wrote these files and never run them against a server. **Every step marked (owner) is the
owner's**: the server, the domain, DNS, TLS and the mail service. Nothing here is deployed by an
agent.

All commands run on the server, from the repository root (a checkout of the release to run), and
use the compose file as `docker compose -f docker/compose.backend.yml ...`, written `compose` below.

## What runs

| Service | Runs as | Does |
|---|---|---|
| `db` | `postgres` image, PostgreSQL 17 | The database, on an internal network with no route out and no published port |
| `migrate` | role `player_owner` | Applies the migrations, then exits. The server starts only after it succeeded |
| `backend` | role `player_app` | The web server: the website and the API, one process, published on `127.0.0.1:8000` only |
| `purge` | role `player_owner` | The hourly purge (see "The purge"). Never serves a request |

The server is **one process** and must stay one: live sessions keep their state in the memory of one
process (plan, section 5). Never add `--workers`, `deploy.replicas` or `--scale backend=2`; a CI
test fails on it.

**The website is served by `backend`.** The image is built with the site inside
(`web/dist/site/`), and the server answers every page address of
[site.md](../design/site.md) (`/sign-in`, `/classes`, `/pair` and the rest), `/download`, the web
player at `/play`, the companion at `/control` and the rider page at `/j`, each with its own
headers. So the reverse proxy forwards **every** path of the site's domain to `backend`, serves no
file itself and adds or replaces no `Content-Security-Policy`, `Referrer-Policy`,
`Cache-Control` or `X-Content-Type-Options`. A change to the site reaches people with a new image (see "Upgrades"). After a
start, `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/sign-in` prints `200`. An uptime
monitor must send GET: HEAD is answered with 405.

**The proxy writes no query string to any log (owner)**: not to the access log and not to the error
log, for every path. Some addresses carry one-time codes in their query. The backend's own log never
has one. This runbook prescribes no proxy; for nginx:

```nginx
# In the http block. $uri is the path alone; the referrer is left out, because it can hold a query too.
log_format no_query '$remote_addr [$time_iso8601] "$request_method $uri" $status $body_bytes_sent';

# In every server block of the site, the one on port 80 that redirects to HTTPS included.
access_log /var/log/nginx/player.log no_query;
# nginx adds the whole request line to each error it logs about a request, and no format changes that.
# At `emerg` it logs none of them; its start-up errors still go to the main error log.
error_log /var/log/nginx/player-error.log emerg;
```

A `location` with an `access_log` or `error_log` of its own must follow the same rule. To check, ask
for `/sign-in?probe=1` on both ports, once with `backend` running and once stopped; then
`grep -r probe= /var/log/nginx` must find nothing.

**The proxy passes the live connection on (owner)**: the desktop app, a phone remote and the rider page
hold a WebSocket on `/api/live/ws`. A proxy that does not forward the upgrade answers it with 404, while every page still opens.
For nginx, in the server block on port 443:

```nginx
location = /api/live/ws {
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    # The same as in the location for all other paths; a location with a header of its own inherits none.
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    # A live connection can be quiet for a while; nginx ends one after 60 seconds by itself.
    proxy_read_timeout 1h;
}
```

"First start", step 6, has the check.

## Settings

All settings are in `docker/.env` (copy `docker/.env.example`; it is never committed). Passwords are
files, not settings.

| Setting | Needed | Meaning |
|---|---|---|
| `PLAYER_SECRETS_DIR` | yes | The directory with the five secret files below |
| `PLAYER_SITE_ORIGIN` | yes | The website's origin, HTTPS, no path. It is what `Origin` must equal and the start of the link in a sign-in mail. The domain is the owner's |
| `PLAYER_BACKEND_ORIGIN` | no, not read by the backend | The backend's address as the desktop app reaches it, the same as `PLAYER_SITE_ORIGIN`. Kept here so that the two are set together. A released app has it from the repository variable of the same name, which the owner sets on GitHub before the first release ([player-release.md](player-release.md), section 4c); for an app that is started with this setting in its environment, the setting wins |
| `PLAYER_TRUSTED_PROXIES` | yes, in practice | Addresses or networks whose `X-Forwarded-For` counts. The host's reverse proxy reaches the published port through the `edge` network (`PLAYER_EDGE_SUBNET`, default `10.213.80.0/24`), so a proxy on the same host shows up as that network's `.1`, `10.213.80.1`, which is the default in `.env.example`. If empty, every client looks like the proxy and the sign-in limits count everybody as one address |
| `PLAYER_SOURCES` | no | JSON list of the sources that may be linked (ADR 0002, section 7). Empty: none |
| `PLAYER_LOG_LEVEL` | no | `DEBUG`, `INFO` (default), `WARNING`, `ERROR` |
| `PLAYER_BACKEND_PORT` | no | Host port on `127.0.0.1`, default 8000 |
| `PLAYER_DB_NAME` | no | Database name, default `player`. Fixed at the first start |
| `PLAYER_BACKEND_VERSION` | no | Tag of the image the compose file builds, default `local` |
| `PLAYER_EDGE_SUBNET` | no | The `edge` network's range, default `10.213.80.0/24`, outside Docker's default pools (172.17 to 172.31, 192.168). If it collides with a network on the host, pick another free range and set `PLAYER_TRUSTED_PROXIES` to its `.1` in the same change; then `compose up -d` recreates the network |
| `PLAYER_PURGE_MINUTE` | no | Minute of the hour for the purge, 0 to 59, default 17 |
| `PLAYER_SMTP_HOST`, `PLAYER_SMTP_TLS`, `PLAYER_SMTP_PORT`, `PLAYER_SMTP_FROM`, `PLAYER_SMTP_USER`, `PLAYER_SMTP_PASSWORD_FILE`, `PLAYER_SMTP_HELO_NAME` | no | Mail (backend README, "Mail"). Leave all of them out (commented) and every mail is dropped; the backend refuses a `PLAYER_SMTP_` setting with a value unless the host is set. With a host, set `PLAYER_SMTP_FROM`, and `PLAYER_SMTP_USER` together with `PLAYER_SMTP_PASSWORD_FILE=/run/secrets/player_smtp_password`. With a host, an empty `PLAYER_SMTP_TLS` or `PLAYER_SMTP_HELO_NAME` stops the backend: leave the line out to get the default |
| `PLAYER_CLASSBEAT_ISSUER`, `PLAYER_CLASSBEAT_CLIENT_ID`, `PLAYER_CLASSBEAT_CLIENT_SECRET_FILE`, `PLAYER_CLASSBEAT_REDIRECT_URI`, `PLAYER_CLASSBEAT_AUTHORIZE_URL`, `PLAYER_CLASSBEAT_TOKEN_URL`, `PLAYER_CLASSBEAT_KEYS_URL` | for anyone to sign in | See "Sign-in with classbeat". All seven or none |

### Secrets

Five files in `PLAYER_SECRETS_DIR`, one value each, one line, never in the repository, the image,
`docker/.env` or an environment value:

| File | Read by | Used for |
|---|---|---|
| `postgres_password` | `db` | The database superuser, only for the first start and for your own maintenance |
| `player_owner_password` | `db` (first start), `migrate`, `purge` | The login of role `player_owner` |
| `player_app_password` | `db` (first start), `backend` | The login of role `player_app` |
| `player_smtp_password` | `backend` | The mail server's password. Holds a placeholder line until mail is set up |
| `classbeat_client_secret` | `backend` | The client secret classbeat issued for this server. Empty until sign-in is set up |

Each service mounts only the files in its row. Make them (owner), as root:

```bash
umask 077
install -d -m 0750 -g 10010 /etc/classbeat-player/secrets   # a directory of your choice, outside the repository
cd /etc/classbeat-player/secrets
for f in postgres_password player_owner_password player_app_password; do openssl rand -base64 33 >"$f"; done
echo unused >player_smtp_password                           # replace with the mail password when mail is set up
: >classbeat_client_secret                                  # empty; filled in under "Sign-in with classbeat"
chgrp 10010 ./*; chmod 0440 ./*
```

The services run as user 10001 with the extra group 10010, so a file readable by group 10010
(mode 0440) is what the compose file expects. `db` is the exception: the postgres image drops
the extra group when it switches to the `postgres` user, so `db` starts as root, reads its
files as root and gives the init script a copy of the two role passwords in a memory-only
directory that only `postgres` can read (`docker/postgres/db-entrypoint.sh`). The copies are
removed after the first start. Never make a secret file world-readable. A password is its
file's first line without the line break (LF or CRLF), on both sides.
A password may hold any characters; the entrypoint escapes it.
All five files must exist, also those not in use yet: Compose does not start a container whose secret
file is missing.

### Sign-in with classbeat

Instructors sign in only with their classbeat account
([ADR 0010](../adr/0010-sign-in-with-classbeat.md)); the player's own email link and passkeys are closed.
**Without these settings the server starts and answers `/healthz`, but nobody can sign in**: no one can
reach their classes, approve a source link, pair a studio computer or start a live class.

**The order, on both servers.** classbeat's runbook `docs/runbooks/oidc-keys.md`, section 1, has its half. It
needs a classbeat release with the overlay `compose.prod.player.yaml` (classbeat #1640).

1. classbeat: make the three key files, add the overlay, set the client id and the redirect address, start.
2. Here: the secret file, the seven settings, the check, the start (below). Sign in once.
3. classbeat: only then set this server's address (`PLAYER_BASE_URL`) for the notices, and start again.

(owner) On the classbeat server, register this server as the player's client (classbeat's runbook for
its player sign-in provider): choose the client id, give the exact redirect address below, and make
the client secret there. Then set all seven here:

| Setting | Value |
|---|---|
| `PLAYER_CLASSBEAT_ISSUER` | classbeat's issuer: its public address, HTTPS, without a final `/` |
| `PLAYER_CLASSBEAT_CLIENT_ID` | The client id registered at classbeat |
| `PLAYER_CLASSBEAT_CLIENT_SECRET_FILE` | Always `/run/secrets/classbeat_client_secret`, the mounted file. The secret itself is never a setting |
| `PLAYER_CLASSBEAT_REDIRECT_URI` | `PLAYER_SITE_ORIGIN` followed by `/api/site/sign-in/classbeat/callback`, the same as registered at classbeat |
| `PLAYER_CLASSBEAT_AUTHORIZE_URL` | The issuer followed by `/oidc/authorize` |
| `PLAYER_CLASSBEAT_TOKEN_URL` | The issuer followed by `/oidc/token` |
| `PLAYER_CLASSBEAT_KEYS_URL` | The issuer followed by `/oidc/jwks` |

(owner) classbeat also tells this server when an account is deleted or signed out everywhere, at
`/api/classbeat/events`. For that, classbeat's operator sets `PLAYER_BASE_URL` in classbeat's `.env` to this
server's `PLAYER_SITE_ORIGIN` (a public DNS name, on port 443) as the last step, after the first sign-in. Signing
in works without it; only those two notices are not sent, so an account deleted at classbeat, or signed out
everywhere there, stays as it was here.

If classbeat's signing key ever leaks, its operator first switches the sign-in off there (classbeat's
`oidc-keys.md`, section 2) and then asks for one step here, at once: `compose restart backend`. The server holds
classbeat's keys in memory and drops them then; restarted earlier, it would fetch the leaked key again.

1. (owner) Write the client secret into the file, in place, so that it keeps its mode and group and the
   secret is in no command line: `cat >/etc/classbeat-player/secrets/classbeat_client_secret`, paste the
   secret, press Enter, then Ctrl-D.
2. (owner) Set the seven lines in `docker/.env`, then compare them with what classbeat publishes
   (ADR 0010, section 3). This runs `docker/check-sign-in.py` in the backend's image, with the
   backend's settings, so build the image first; the server on the host needs no Python:
   ```bash
   compose build
   compose run --rm --no-deps -T --entrypoint python backend -I - <docker/check-sign-in.py
   ```
   It fetches only classbeat's discovery document and says for `PLAYER_CLASSBEAT_ISSUER`,
   `_AUTHORIZE_URL`, `_TOKEN_URL` and `_KEYS_URL` whether it `agrees` or `DIFFERS`. It ends with 0
   when all four agree, 1 when one differs, would be refused by the backend or is not set, and 2, with
   the reason, when it could not check. Do not go on before it ends with 0. The client id, the secret and the redirect address are
   not in that document, so it does not check them; it never opens the secret's file. Run before the
   first start, the command leaves the project's two networks and an empty database volume behind; the
   first start uses them and creates the database in that volume as usual.
3. `compose up -d --force-recreate --wait backend`. The backend reads the settings and the file at start
   only, so repeat this after every change, also when the secret is replaced.
4. Add the instructor's classbeat email address to the allowlist (below), and sign in on the site.

An incomplete or wrong set stops the backend, which then restarts over and over: the last line of
`compose logs --tail 1 backend` names the setting or the file to correct (one at a time) and shows no value.
`classbeat key set not fetched` in the log means that the server runs but could not reach
`PLAYER_CLASSBEAT_KEYS_URL`; sign-in works within a few minutes after classbeat answers. A sign-in that always comes back to
the sign-in page with an error can also be a wrong client id or secret, which only classbeat can
tell.

## First start

1. (owner) A server with Docker and Compose, a domain for `PLAYER_SITE_ORIGIN`, DNS and a reverse
   proxy that terminates TLS and forwards to `http://127.0.0.1:8000`. The proxy must set
   `X-Forwarded-For` to the client's address and replace any value the client sent.
2. Check out the release, create the secret files (above) and `docker/.env`.
3. `compose config` must print the file without an error.
4. `compose up -d --build --wait`. On the very first start `db` creates the database, runs
   `backend/db/init/10-roles.sql` (the three roles) and `docker/postgres/20-passwords.sh` (the two
   logins), then `migrate` applies the migrations and `backend` starts.
5. `compose ps` shows `db` and `backend` healthy, `migrate` exited with 0, `purge` running.
   `curl http://127.0.0.1:8000/healthz` answers `{"status":"ok"}`.
6. The live connection, from outside through the public address; it must print `101` (curl ends by itself after
   3 seconds). `404` means that the proxy does not forward the upgrade ("What runs"):
   ```bash
   curl --http1.1 -s -o /dev/null -w '%{http_code}\n' --max-time 3 \
     -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
     -H 'Sec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==' https://<PLAYER_SITE_ORIGIN's host>/api/live/ws
   ```
7. Add the first person to the allowlist (below), then sign in on the site. This needs the settings of
   "Sign-in with classbeat" (above); without them the server runs and nobody can sign in.

The database's init scripts run only on an empty data volume. If the first start failed half way,
remove the volume (`compose down -v`, this deletes the data) and start again.

## The allowlist (owner)

Only addresses on the allowlist can sign in (ADR 0002, section 9). The commands run as
`player_owner` in a throwaway container; they refuse any other role.

```bash
compose run --rm migrate admin allowlist add someone@example.com
compose run --rm migrate admin allowlist remove someone@example.com
compose run --rm migrate admin allowlist list
```

An address is trimmed and lower-cased first. Exit status 0 is done, 1 refused or failed, 2 bad input.

## The purge

`auth_purge_expired()` deletes the expired authentication rows (ADR 0002, section 9).
It runs **every hour at minute 17** (`PLAYER_PURGE_MINUTE`) in the `purge` service: a small shell
scheduler (`docker/purge-loop.sh`) that calls `python -m player_backend.admin purge` as
`player_owner`. It was chosen over a systemd timer because it needs nothing on the host, starts with
the stack, and is covered by the same CI test as the rest of the deploy files. It keeps no state;
a failed run is logged and tried again an hour later, and the container restarts with the stack.

```bash
compose logs --since 3h purge                 # "purge-loop: purge done" once an hour
compose run --rm migrate purge                # run it once by hand
```

Each run logs one line per kind, always the same ten in the same order, between
"purge-loop: purge starting" and "purge-loop: purge done":

```
purged login_links: 0
purged login_challenges: 3
...
purged audit_events: 0
```

The kinds are `login_links`, `login_challenges`, `pairings`, `source_link_codes`, `rate_limits`,
`classbeat_sign_ins`, `classbeat_event_ids`, `sessions`, `devices` and `audit_events`; the number
is how many rows that run removed (0 when none). Only kind names and numbers are printed.

A missing "done" line for more than two hours, or any "FAILED", is a fault: read the `purge` logs.
If the function reports other kinds than these ten, or a count that is not a non-negative number,
the command rolls the purge back, prints a one-line message to its error output and exits 1, so
the run is logged as "FAILED". A database error is shown as its type and SQLSTATE.

## Upgrades

1. Read the release notes for changes to settings; add new ones to `docker/.env`. A secret file added
   since (`classbeat_client_secret`, #1297) must exist before step 3, empty if it is not used, with the
   group and mode of the others ("Secrets"). As root, in `PLAYER_SECRETS_DIR` (an existing file keeps
   its content):
   `touch classbeat_client_secret; chgrp 10010 classbeat_client_secret; chmod 0440 classbeat_client_secret`
2. Back up the database first (below).
3. Check out the new release and build it while the old server still runs: `compose build`. Then run
   the check of step 2 under "Sign-in with classbeat". It shows a wrong issuer or endpoint address
   before the stop. It does **not** check the client id, the secret or the redirect address: a fault in
   those shows only after the start. Exit 2 means that nothing was compared. A server without sign-in
   settings gets it (`PLAYER_CLASSBEAT_ISSUER is not set`), which is then expected; with settings, mend
   the reason it prints before the stop.
4. Stop the old server: `compose stop backend`. An old server running against a newer database
   can answer requests wrongly (for example the change of rate-limit counting in migration 0009,
   which an old server reads as an unknown token, and the player then forgets its pairing).
5. `compose up -d --wait`. `migrate` runs before the new server starts; each migration runs
   once, in its own transaction, and a changed applied migration is refused (backend README).
   `backend` starts only after `migrate` succeeded, so a failed `migrate` leaves **no** server
   running. The migrations before the failing one stay applied. Read `compose logs migrate`; fix
   the cause and run step 5 again, or go back as in step 6.
6. `compose ps` and `/healthz` as in "First start". To go back, stop `backend`, restore the
   backup from step 2 (migrations are not reversed, and an old server must not run against a
   newer database), then check out the old release and start it.

The server is down from `compose stop backend` until the new one is healthy (the migrations and
the start); there is no second process to take over, by design.

## Backup (owner)

```bash
compose exec -T db sh -c 'pg_dump -U postgres -Fc "$POSTGRES_DB"' >player-$(date +%F).dump
```

Store the dump encrypted and off the server. The dump holds hashes, never a token or a password.

To restore, with `backend` and `purge` stopped, into the database the dump came from:

```bash
compose stop backend purge
compose exec -T db sh -c 'pg_restore -U postgres --clean --if-exists -d "$POSTGRES_DB"' <player-YYYY-MM-DD.dump
compose up -d --wait
```

The restore expects the database and its roles to exist already, as they do on a server that
has run `compose up` once; on a new server, run `compose up -d --wait` first, then the steps above.
`compose up` runs `migrate` again, which applies only the migrations the dump does not have.

## Rotating a database password

1. Overwrite the file in `PLAYER_SECRETS_DIR` **in place** (`cat >file`, not a new file that
   replaces it): a container sees a replaced file only after it is recreated, and `db` too.
   Keep mode 0440 and group 10010.
2. Change the role from the same file, as root in the `db` container:
   ```bash
   compose exec db set-role-password.sh player_app /run/secrets/player_app_password
   compose exec db set-role-password.sh player_owner /run/secrets/player_owner_password
   ```
3. `compose up -d --force-recreate db backend purge` so every container mounts the new file and
   reads it again (`migrate` reads it the next time it runs).

## Checklist of the owner's steps

Server and Docker; domain, DNS and TLS and the reverse proxy; the secret files; `docker/.env`
(`PLAYER_SITE_ORIGIN`, `PLAYER_TRUSTED_PROXIES`, sign-in with classbeat, mail); registering this server
at classbeat, its client secret and classbeat's `PLAYER_BASE_URL` (last, after the
first sign-in); the check of those settings; no query string in the proxy's logs and the live connection passed on ("What runs"); the mail service
and its password
(`docs/owner.md`); the first allowlist entry; backups. Agents do none of them.
