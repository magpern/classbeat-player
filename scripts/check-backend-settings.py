"""Compares the settings the backend reads with what docker/compose.backend.yml passes to it.

Called by scripts/test-backend-deploy.sh as `check-backend-settings.py <root> <env file> <tmp dir>`
(Docker Compose needed; `config` only reads files, nothing is started; #95, #1297).

The backend's own loaders run on an environment that records each name they ask for, once with
mail and classbeat sign-in on and once with both off. Every recorded name must be passed by the
compose file and be in docker/.env.example, and the compose file passes no name that nobody reads,
so a new setting cannot be forgotten. The values are the examples of docker/.env.example, so those
are checked too.

The recording sees only what these two runs reach, so every module is also read by its syntax tree
(backend_reads.py, #1305, whose docstring is the rule): no module may name the environment outside
the reading functions and the list OWNER_ONLY, and every name asked for under any condition counts.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
BASE_ENV = Path(sys.argv[2])
TMP = Path(sys.argv[3])
SOURCE = ROOT / "backend/src/player_backend"
COMPOSE = ROOT / "docker/compose.backend.yml"
EXAMPLE = (ROOT / "docker/.env.example").read_text(encoding="utf-8")

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's directory out
sys.path.insert(0, str(SOURCE.parent))
from backend_reads import read_settings  # noqa: E402
from player_backend.classbeat_settings import ClassbeatSettings  # noqa: E402
from player_backend.settings import Settings, SettingsError  # noqa: E402
from player_backend.smtp_settings import SmtpSettings  # noqa: E402

# Every module that reads the process's environment. The first three make the server's settings and
# are run below.
LOADERS = {"settings.py", "smtp_settings.py", "classbeat_settings.py"}
# The short list: modules that must read a name themselves, each with the reason.
OWNER_ONLY = {
    # The operator's commands run on their own, with the one address the entrypoint makes for them.
    "admin.py": {"PLAYER_DATABASE_OWNER_URL"},
    "db/migrate.py": {"PLAYER_DATABASE_OWNER_URL"},
}
# Made by docker/backend-entrypoint.sh from a secret file, and what it makes it from.
BY_ENTRYPOINT = {"PLAYER_DATABASE_URL"}
FOR_ENTRYPOINT = {"PLAYER_DB_HOST", "PLAYER_DB_NAME"}
# A secret in a variable: asked for only to refuse it, so it is never passed.
REFUSED = {"PLAYER_SMTP_PASSWORD", "PLAYER_CLASSBEAT_CLIENT_SECRET"}

problems: list[str] = []


def check(good: bool, text: str) -> None:
    # At once: a loader that refuses what compose passed ends the script after the reason is shown.
    print(("ok: " if good else "FAIL: ") + text, flush=True)
    if not good:
        problems.append(text)


class Recorder(dict[str, str]):
    """An environment that keeps each name asked for."""

    def __init__(self, values: dict[str, str]) -> None:
        super().__init__(values)
        self.asked: set[str] = set()

    def get(self, key, default=None):  # type: ignore[no-untyped-def, override]
        self.asked.add(key)
        return super().get(key, default)

    def __getitem__(self, key: str) -> str:
        self.asked.add(key)
        return super().__getitem__(key)

    def __contains__(self, key: object) -> bool:
        self.asked.add(str(key))
        return super().__contains__(key)


def examples(prefix: str) -> dict[str, str]:
    """The commented example lines of docker/.env.example that start with `prefix`."""
    return dict(re.findall(rf"^# ({prefix}[A-Z_]+)=(.+)$", EXAMPLE, re.M))


def composed(extra: dict[str, str]) -> tuple[dict[str, str], set[str], str]:
    """What compose gives the backend with `extra` in docker/.env: values, names, the whole text."""
    env_file = TMP / "settings.env"
    lines = "".join(f"{name}={value}\n" for name, value in extra.items())
    env_file.write_text(BASE_ENV.read_text(encoding="utf-8") + lines, encoding="utf-8")
    # The caller's own variables would win over the file.
    clean = {k: v for k, v in os.environ.items() if not k.startswith("PLAYER_")}
    command = ["docker", "compose", "-f", str(COMPOSE), "--env-file", str(env_file)]
    text = subprocess.run(
        [*command, "config", "--format", "json"], env=clean, check=True, capture_output=True, text=True
    ).stdout
    passed = json.loads(text)["services"]["backend"]["environment"]
    # A name without a value (null) is not set in the container.
    values = {name: value for name, value in passed.items() if value is not None}
    return values, set(passed), text


def load(values: dict[str, str]) -> tuple[Recorder, SmtpSettings | None, ClassbeatSettings | None]:
    env = Recorder({**values, "PLAYER_DATABASE_URL": "postgresql://player_app:x@db/player"})
    settings = Settings.from_env(env)
    return env, SmtpSettings.from_env(env), ClassbeatSettings.from_env(settings.site_origin, env)


readers = {
    path.relative_to(SOURCE).as_posix()
    for path in SOURCE.rglob("*.py")
    if re.search(r"\benviron\b|\bgetenv\b", path.read_text(encoding="utf-8"))
}
check(
    readers == LOADERS | set(OWNER_ONLY),
    f"the modules that read the environment are the known ones (add a new one here): {sorted(readers)}",
)

# Every read in the code, whatever condition it stands under.
in_code: set[str] = set()
for path in sorted(SOURCE.rglob("*.py")):
    module = path.relative_to(SOURCE).as_posix()
    found, wrong = read_settings(
        path.read_text(encoding="utf-8"),
        loader=module in LOADERS,
        direct=OWNER_ONLY.get(module, ()),
    )
    for problem in wrong:
        check(False, f"{module} {problem}")
    if module in LOADERS:
        in_code |= found

mail, classbeat = examples("PLAYER_SMTP_"), examples("PLAYER_CLASSBEAT_")
secret = "PLACEHOLDER-secret-in-a-file"
for group, name, mounted in (
    (mail, "PLAYER_SMTP_PASSWORD_FILE", "player_smtp_password"),
    (classbeat, "PLAYER_CLASSBEAT_CLIENT_SECRET_FILE", "classbeat_client_secret"),
):
    check(group.get(name) == f"/run/secrets/{mounted}", f".env.example names the mounted file in {name}")
    (TMP / mounted).write_text(secret + "\n", encoding="utf-8")
    group[name] = str(TMP / mounted)

# With mail and classbeat sign-in, every name is asked for.
complete = {**mail, **classbeat}
_, names, _ = composed({})
probe = Recorder({"PLAYER_SITE_ORIGIN": "https://player.example.com", **complete})
probe["PLAYER_DATABASE_URL"] = "postgresql://player_app:x@db/player"
SmtpSettings.from_env(probe)
ClassbeatSettings.from_env(Settings.from_env(probe).site_origin, probe)
wanted = probe.asked | load(composed({})[0])[0].asked | in_code
wanted -= BY_ENTRYPOINT | REFUSED
missing, unread = wanted - names, names - wanted - FOR_ENTRYPOINT
check(not missing, f"the compose file passes every setting the backend reads (missing: {sorted(missing)})")
check(not unread, f"the compose file passes no setting that nobody reads (unread: {sorted(unread)})")
unlisted = {name for name in wanted if not re.search(rf"^(# )?{name}=", EXAMPLE, re.M)}
check(not unlisted, f".env.example lists every setting the backend reads (missing: {sorted(unlisted)})")

# What compose passes is what the backend gets.
_, no_mail, no_sign_in = load(composed({})[0])
check(no_mail is None and no_sign_in is None, "without mail and classbeat settings the backend loads, both off")
values, _, text = composed(complete)
_, got_mail, got = load(values)
check(got_mail is not None and got_mail.password == secret, "the mail settings arrive, the password from its file")
check(
    got is not None
    and got.client_secret == secret
    and [got.issuer, got.client_id, got.redirect_uri, got.authorize_url, got.token_url, got.keys_url]
    == [
        classbeat["PLAYER_CLASSBEAT_" + name]
        for name in ("ISSUER", "CLIENT_ID", "REDIRECT_URI", "AUTHORIZE_URL", "TOKEN_URL", "KEYS_URL")
    ],
    "the classbeat settings arrive, the client secret from its file",
)
check(secret not in text, "no secret file's content is in what compose prints")
_, _, text = composed({name: secret for name in REFUSED})
check(secret not in text, "a secret written as a value in docker/.env is not passed on")

# An incomplete set stops the server and names what is missing, without a value.
for name in sorted(classbeat):
    for label, partial in (
        ("missing", {k: v for k, v in classbeat.items() if k != name}),
        ("empty", {**classbeat, name: ""}),
    ):
        try:
            load(composed(partial)[0])
            message = "accepted"
        except SettingsError as error:
            message = str(error)
        shown = [v for v in (*classbeat.values(), secret) if v in message]
        check(bool(re.search(rf"\b{name}\b", message)) and not shown, f"{label} {name} is refused by name")

sys.exit(1 if problems else 0)
