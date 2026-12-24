"""Compares the classbeat sign-in settings with classbeat's discovery document (ADR 0010, 3).

The owner runs it on the server, in the backend's image and with the backend's settings, before the
backend is started (docs/runbooks/backend-deploy.md, "Sign-in with classbeat"):

    docker compose -f docker/compose.backend.yml run --rm --no-deps -T \\
      --entrypoint python backend -I - <docker/check-sign-in.py

It asks one thing of the network: GET `<issuer>/.well-known/openid-configuration`, HTTPS only, with
no redirect followed, no proxy from the environment, a time limit and a size limit. Nothing of the
settings is sent beyond that address. The client secret's file is never opened, and no value of a
setting is printed: a line names a setting, and may show what classbeat publishes.

A setting the backend would refuse to start with (classbeat_settings.py: HTTPS, a lower-case host,
no user, query or fragment, each address on the issuer's exact origin) is never said to agree.

Exit status: 0 every compared setting agrees, 1 one differs, is refused or is not set, 2 not
checked.
Standard library only.
"""

from __future__ import annotations

import errno
import http.client
import json
import os
import re
import signal
import socket
import ssl
import sys
import urllib.error
import urllib.request
from collections.abc import Mapping
from urllib.parse import urlsplit

PREFIX = "PLAYER_CLASSBEAT_"
# The setting and the field of the document that must hold the same text.
COMPARED = (
    ("ISSUER", "issuer"),
    ("AUTHORIZE_URL", "authorization_endpoint"),
    ("TOKEN_URL", "token_endpoint"),
    ("KEYS_URL", "jwks_uri"),
)
NOT_COMPARED = ("CLIENT_ID", "CLIENT_SECRET_FILE", "REDIRECT_URI")
PATH = "/.well-known/openid-configuration"
TIME_LIMIT = 5  # seconds for the whole fetch
SIZE_LIMIT = 64 * 1024  # bytes
# The host of an address as the backend takes it (classbeat_settings.py, `_HOST`).
HOST = re.compile(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?")
TOO_SLOW = f"classbeat did not answer within {TIME_LIMIT} seconds"
# OpenSSL's verify codes that say more than "not trusted".
CERTIFICATE = {
    9: "is not valid yet (is this server's clock right?)",
    10: "has expired (or this server's clock is wrong)",
    62: "is for another name",
    64: "is for another address",
}


class NotChecked(Exception):
    """Why there is no comparison. The text holds no setting's value."""


class TooSlow(BaseException):
    """Not an Exception, so that nothing under the fetch can take it for an ordinary error."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        return None


def too_slow(signum: int, frame: object) -> None:
    raise TooSlow


def address(issuer: str) -> str:
    """The discovery document's address: HTTPS, without a user, a query or a fragment."""
    try:
        parts = urlsplit(issuer)
        parts.port  # noqa: B018  (raises for a port that is not a number)
    except ValueError:
        parts = None
    if (
        parts is None
        or parts.scheme != "https"
        or not parts.hostname
        or "@" in parts.netloc
        or parts.query
        or parts.fragment
        or any(c.isspace() or not c.isprintable() for c in issuer)
    ):
        raise NotChecked(f"{PREFIX}ISSUER must be an https:// address without a user or a query")
    return issuer.rstrip("/") + PATH


def why_not_reached(reason: object) -> str:
    """One sentence for the kind of failure. Never the error's text, which can hold addresses."""
    if isinstance(reason, ssl.SSLCertVerificationError):
        fault = CERTIFICATE.get(reason.verify_code, "is not from an authority this image trusts")
        return f"classbeat's certificate was not accepted: it {fault}"
    if isinstance(reason, ssl.SSLError):
        return "the TLS connection to classbeat failed (does that port speak HTTPS?)"
    if isinstance(reason, TimeoutError):
        return TOO_SLOW
    if isinstance(reason, socket.gaierror):
        return "classbeat's host name was not found"
    if isinstance(reason, ConnectionRefusedError):
        return "the connection was refused: nothing listens at that address and port"
    if isinstance(reason, (ConnectionResetError, http.client.RemoteDisconnected)):
        return "the connection was closed without an answer"
    if isinstance(reason, OSError) and reason.errno in (errno.ENETUNREACH, errno.EHOSTUNREACH):
        return "there is no network route to classbeat"
    return f"the connection to classbeat failed ({type(reason).__name__})"


def origin(url: str) -> str | None:
    """`https://host[:port]` of an address the backend takes, else None (`_https_origin` there)."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if (
        parts.scheme != "https"
        or HOST.fullmatch(parts.netloc) is None
        or parts.query
        or parts.fragment
        or any(c.isspace() for c in url)
    ):
        return None
    return f"https://{parts.netloc}"


def refusal(name: str, url: str, issuer: str) -> str | None:
    """Why the backend does not start with `url` as the setting `name`, or None."""
    own = origin(url)
    if own is None:
        return "not an https:// address with a lower-case host and no user, query or fragment"
    if name != "ISSUER" and own != origin(issuer):
        return "not on the issuer's exact origin"
    return None


def fetch(url: str) -> dict[str, object]:
    # No proxy from the environment, as the backend's own calls to classbeat.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    signal.signal(signal.SIGALRM, too_slow)
    signal.alarm(TIME_LIMIT)
    try:
        with opener.open(request, timeout=TIME_LIMIT) as answer:
            if answer.status != 200:
                raise NotChecked(f"classbeat answered {answer.status}, not 200")
            body = answer.read(SIZE_LIMIT + 1)
    except TooSlow:
        raise NotChecked(TOO_SLOW) from None
    except urllib.error.HTTPError as error:
        redirect = " (a redirect, which is not followed)" if 300 <= error.code < 400 else ""
        raise NotChecked(f"classbeat answered {error.code}{redirect}, not 200") from None
    except NotChecked:
        raise
    except Exception as error:  # a name, connection, TLS or protocol fault
        raise NotChecked(why_not_reached(getattr(error, "reason", error))) from None
    finally:
        signal.alarm(0)
    if len(body) > SIZE_LIMIT:
        raise NotChecked(f"the document is larger than {SIZE_LIMIT} bytes")
    try:
        document = json.loads(body.decode("utf-8"))
    except (ValueError, RecursionError):
        raise NotChecked("the answer is not JSON") from None
    if not isinstance(document, dict):
        raise NotChecked("the answer is not a discovery document")
    return document


def compare(settings: Mapping[str, str], document: Mapping[str, object]) -> list[tuple[bool, str]]:
    """One line for each compared setting: whether it agrees, and what to say."""
    lines = []
    for name, field in COMPARED:
        setting, published = settings[name], document.get(field)
        if not setting:
            lines.append((False, f"DIFFERS: {PREFIX}{name} is not set"))
            continue
        why = refusal(name, setting, settings["ISSUER"])
        if setting == published:
            if why is None:
                lines.append((True, f"agrees: {PREFIX}{name}"))
            else:
                lines.append(
                    (
                        False,
                        f"REFUSED: {PREFIX}{name}: the backend does not start with it: {why}."
                        " classbeat's own document publishes this value, so the fault is there",
                    )
                )
            continue
        # What classbeat publishes is public; `ascii` keeps control characters off the terminal.
        shown = ascii(published)[:200] if isinstance(published, str) else "nothing"
        text = f"DIFFERS: {PREFIX}{name}: classbeat publishes {shown} as {field}"
        if why is not None:
            text += f"; the backend does not start with the setting: {why}"
        if isinstance(published, str) and refusal(name, published, settings["ISSUER"]):
            text += "; it would not start with the published value either"
        lines.append((False, text))
    return lines


def main() -> int:
    # The same trimming as the backend's (classbeat_settings.py). Only these names are read.
    settings = {name: os.environ.get(PREFIX + name, "").strip() for name, _ in COMPARED}
    try:
        if not settings["ISSUER"]:
            raise NotChecked(f"{PREFIX}ISSUER is not set, so there is no classbeat to ask")
        document = fetch(address(settings["ISSUER"]))
    except NotChecked as reason:
        print(f"not checked: {reason}", file=sys.stderr)
        return 2
    lines = compare(settings, document)
    for _, text in lines:
        print(text)
    others = ", ".join(PREFIX + name for name in NOT_COMPARED)
    print(f"not compared (the document does not carry them): {others}")
    return 0 if all(agrees for agrees, _ in lines) else 1


if __name__ == "__main__":
    raise SystemExit(main())
