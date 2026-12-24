"""The text of a publication, through the real route: a class key has no control character, and
every string is valid Unicode. Anything else is a malformed publication: 422, counted as the
token's use, and nothing stored. The key's rule is the contract's (publication.schema.json) and
the same as a path's (route_path_policy.py)."""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

import httpx
import pytest
from jsonschema import Draft202012Validator

from player_backend.class_schemas import schemas
from player_backend.route_path_policy import has_control_character
from tests import sourcehelp as sh
from tests.jsonhelp import BEYOND, nested
from tests.sitehelp import Browser, Site

EMAIL = "teacher@example.test"
HITS = "SELECT coalesce(sum(hits), 0) FROM player.rate_limits"
CONTROLS = ("\x00", "\t", "\n", "\r", "\x1f", "\x7f", "\x85", "\x9f")
# Half of a surrogate pair alone: an escape JSON allows, and no character of Unicode.
HALVES = ("\ud800", "\udfff")
# The envelope and the document are 2 of the 1000 levels.
DEEPER = nested(999)
VERY_DEEP = nested(500_000)


@pytest.fixture
def linked(site: Site) -> tuple[Browser, str]:
    """The source's server and its token for the account."""
    site.allow(EMAIL)
    token = sh.link(site, site.sign_in(EMAIL))
    return sh.server(site, raise_errors=False), token


def _send(app: Browser, token: str, raw: bytes) -> httpx.Response:
    headers = {**sh.bearer(token), "Content-Type": "application/json"}
    return app.post(sh.PUBLICATIONS, content=raw, headers=headers)


def _hits(site: Site) -> int:
    row = site.su.execute(HITS).fetchone()
    assert row is not None
    return int(str(row[0]))


def _refused_and_counted(site: Site, app: Browser, token: str, raw: bytes) -> None:
    site.su.execute("UPDATE player.source_links SET last_used_at = NULL")
    before = _hits(site)
    answer = _send(app, token, raw)
    assert answer.status_code == 422 and answer.json() == {"error": "invalid_publication"}
    assert _hits(site) == before + 1
    used = site.su.execute("SELECT last_used_at IS NOT NULL FROM player.source_links")
    assert used.fetchone() == (True,)
    assert site.su.execute("SELECT count(*) FROM player.classes").fetchone() == (0,)
    assert site.su.execute("SELECT count(*) FROM player.account_sync").fetchone() == (0,)


@pytest.mark.parametrize("removal", [False, True], ids=["class", "removal"])
@pytest.mark.parametrize("spoiler", CONTROLS + HALVES, ids=ascii)
def test_a_key_outside_the_rule_is_refused_and_counted(
    site: Site, linked: tuple[Browser, str], spoiler: str, removal: bool
) -> None:
    app, token = linked
    doc = None if removal else sh.document()
    for key in (spoiler + "c", "a" + spoiler + "b", "c" + spoiler):
        raw = json.dumps(sh.envelope(key, 1, doc)).encode()
        _refused_and_counted(site, app, token, raw)


@pytest.mark.parametrize("removal", [False, True], ids=["class", "removal"])
def test_a_key_that_is_not_utf8_is_refused_and_counted(
    site: Site, linked: tuple[Browser, str], removal: bool
) -> None:
    app, token = linked
    raw = json.dumps(sh.envelope("a?b", 1, None if removal else sh.document())).encode()
    for spoiler in (b"\xed\xa0\x80", b"\xff"):
        _refused_and_counted(site, app, token, raw.replace(b"a?b", b"a" + spoiler + b"b"))


@pytest.mark.parametrize(
    "change",
    [
        {"title": "Ride \ud800"},
        {"later_field": "\ud800"},
        {"later_\ud800": 1},
        {"later_field": [{"x\ud800": "y"}]},
    ],
    ids=ascii,
)
def test_a_document_text_that_is_not_unicode_is_refused_and_counted(
    site: Site, linked: tuple[Browser, str], change: dict[str, Any]
) -> None:
    app, token = linked
    # A later minor: the fields this backend does not know are kept, so they would be stored.
    body = sh.envelope("c1", 1, {**sh.document(), "format_version": "1.7"})
    body["document"]["class"].update(change)
    _refused_and_counted(site, app, token, json.dumps(body).encode())


@pytest.mark.parametrize("member", [DEEPER, VERY_DEEP, *BEYOND.values()], ids=lambda m: m[:12])
def test_a_document_beyond_the_readers_limits_is_refused_and_counted(
    site: Site, linked: tuple[Browser, str], member: str
) -> None:
    app, token = linked
    raw = json.dumps(sh.envelope("c1", 1, {**sh.document(), "format_version": "1.7"}))
    spoiled = raw.replace('"document": {', '"document": {' + member + ", ")
    assert spoiled != raw
    _refused_and_counted(site, app, token, spoiled.encode())


def test_a_uuid_key_is_stored_and_removed(site: Site, linked: tuple[Browser, str]) -> None:
    app, token = linked
    key = str(uuid4())
    first = sh.publish(app, token, sh.envelope(key, 1, sh.document("Monday")))
    assert first.status_code == 200 and first.json()["status"] == "applied"
    assert sh.class_rows(site, EMAIL) == [(key, 1, "class", "Monday", 1)]
    read = app.get(f"{sh.CLASSES}/{key}", headers=sh.bearer(token))
    assert read.status_code == 200 and read.json()["source_class_id"] == key
    assert sh.publish(app, token, sh.envelope(key, 2, None)).json()["status"] == "applied"
    assert sh.class_rows(site, EMAIL) == [(key, 2, "removal", None, 2)]


def test_an_escaped_pair_in_a_key_is_one_character(site: Site, linked: tuple[Browser, str]) -> None:
    app, token = linked
    raw = json.dumps(sh.envelope("ride \U0001f6b2", 1, sh.document("Bike"))).encode()
    assert rb"\ud83d\udeb2" in raw
    assert _send(app, token, raw).status_code == 200
    assert sh.class_rows(site, EMAIL) == [("ride \U0001f6b2", 1, "class", "Bike", 1)]


def test_the_contracts_rule_for_a_key_is_the_paths_rule() -> None:
    """Over every character: the contract refuses exactly those a path may not have. The
    others are given to it 100 at a time, the longest key, as each in turn takes seconds."""
    key = Draft202012Validator(schemas()[1]["properties"]["source_class_id"])

    def passes(text: str) -> bool:
        return key.is_valid(text)  # pyright: ignore[reportUnknownMemberType]

    characters = [chr(c) for c in range(0x110000)]
    refused = [c for c in characters if has_control_character(c)]
    allowed = [c for c in characters if not has_control_character(c)]
    assert len(refused) == 65
    for c in refused:
        assert not any(passes(text) for text in (c, c + "a", "a" + c + "a", "a" + c)), ascii(c)
    for start in range(0, len(allowed), 100):
        assert passes("".join(allowed[start : start + 100])), hex(ord(allowed[start]))
