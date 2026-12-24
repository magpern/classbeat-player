"""Each place that reads a JSON text from outside gives one beyond the reader's limits its own
ordinary refusal, counted as its others are (json_text_policy.py). The spoiled texts are right in
every other way, signatures too, so nothing but the reader refuses them. A publication's are in
test_publication_text.py."""

from __future__ import annotations

import json
import time
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from typing import Any

import httpx
import pytest

from player_backend.classbeat_http import READ_MAX
from player_backend.classbeat_keys import KeySet
from player_backend.live_wire_policy import decode
from tests import passkeyhelp
from tests import sourcehelp as sh
from tests.classbeathelp import (
    EVENTS,
    FORM,
    SESSIONS_REVOKED,
    FakeClassbeat,
    b64url,
    client,
    event_body,
    event_claims,
    event_header,
)
from tests.jsonhelp import BEYOND_SMALL, WITHIN, with_member
from tests.livehelp import SCHEMA, closed, companion_state, hello, live_app, recv
from tests.passkeyhelp import Authenticator
from tests.sitehelp import SESSION_COOKIE, Browser, Site, running_site, subject_of
from tests.test_classbeat_sign_in import ERROR, back, start

EMAIL = "ann@example.test"
FAR_TOO_DEEP = "[" * 11_500
HITS = "SELECT coalesce(sum(hits), 0)::int FROM player.rate_limits"
beyond = pytest.mark.parametrize("member", BEYOND_SMALL.values(), ids=BEYOND_SMALL)
within = pytest.mark.parametrize("member", WITHIN.values(), ids=WITHIN)


@dataclass
class Spoiled(FakeClassbeat):
    """classbeat whose answers can carry one more member, or be another text."""

    answer_member: str | None = None
    keys_member: str | None = None
    answer_text: bytes | None = None

    def post_token(self, form: Mapping[str, str]) -> bytes:
        answer = super().post_token(form)
        if self.answer_text is not None:
            return self.answer_text
        if self.answer_member is None:
            return answer
        return with_member(answer.decode(), self.answer_member).encode()

    def get_keys(self) -> bytes:
        keys = super().get_keys()
        if self.keys_member is None:
            return keys
        return with_member(keys.decode(), self.keys_member).encode()


@pytest.fixture
def fake() -> Spoiled:
    return Spoiled(user={"sub": subject_of(EMAIL), "email": EMAIL, "email_verified": True})


@pytest.fixture
def site(app_url: str, db_url: str, fake: Spoiled) -> Iterator[Site]:
    with running_site(app_url, db_url, classbeat=client(fake)) as running:
        yield running


@pytest.fixture
def live(monkeypatch: pytest.MonkeyPatch) -> Iterator[Any]:
    with live_app(monkeypatch) as running:
        yield running


def _hits(site: Site) -> int:
    row = site.su.execute(HITS).fetchone()
    assert row is not None
    return int(str(row[0]))


# --- a signed token's parts: classbeat's events ------------------------------------------------


def _post_event(site: Site, token: str) -> httpx.Response:
    server = site.browser(headers={"User-Agent": "classbeat-events/1"}, raise_errors=False)
    return server.post(EVENTS, content=event_body(token).encode(), headers=FORM)


def _event_refused_and_counted(site: Site, token: str) -> None:
    before = _hits(site)
    answer = _post_event(site, token)
    assert (answer.status_code, answer.json()) == (400, {"error": "bad_event"})
    assert _hits(site) == before + 1
    kept = site.su.execute("SELECT count(*) FROM player.classbeat_event_ids").fetchone()
    assert kept == (0,)


def _event_texts() -> tuple[str, str]:
    claims = event_claims(SESSIONS_REVOKED, int(time.time()), subject_of(EMAIL))
    return json.dumps(event_header()), json.dumps(claims)


@beyond
def test_an_event_tokens_parts(site: Site, fake: Spoiled, member: str) -> None:
    head, claims = _event_texts()
    _event_refused_and_counted(site, fake.key.sign_texts(with_member(head, member), claims))
    _event_refused_and_counted(site, fake.key.sign_texts(head, with_member(claims, member)))


def test_an_event_token_as_deep_as_its_size_allows(site: Site, fake: Spoiled) -> None:
    _event_refused_and_counted(site, b64url(FAR_TOO_DEEP.encode()) + ".e30.AA")
    head, _ = _event_texts()
    _event_refused_and_counted(site, fake.key.sign_texts(head, FAR_TOO_DEEP))


@within
def test_an_event_token_within_the_limits(site: Site, fake: Spoiled, member: str) -> None:
    head, claims = _event_texts()
    token = fake.key.sign_texts(with_member(head, member), with_member(claims, member))
    assert _post_event(site, token).status_code == 200


# --- classbeat's answers -----------------------------------------------------------------------


def _come_back(site: Site, fake: Spoiled) -> str:
    site.allow(EMAIL)
    browser = site.browser(raise_errors=False)
    answer = back(browser, fake.authorize(start(browser)))
    assert answer.status_code == 303
    assert (browser.cookies.get(SESSION_COOKIE) is None) == (answer.headers["location"] == ERROR)
    return answer.headers["location"]


@beyond
def test_the_token_endpoints_answer(site: Site, fake: Spoiled, member: str) -> None:
    fake.answer_member = member
    assert _come_back(site, fake) == ERROR


@pytest.mark.parametrize("text", ["[" * READ_MAX, '{"id_token": "' + "a" * READ_MAX + '"}'])
def test_the_token_endpoints_answer_as_large_as_it_can_be(
    site: Site, fake: Spoiled, text: str
) -> None:
    fake.answer_text = text.encode()
    assert _come_back(site, fake) == ERROR


@beyond
def test_the_key_set(member: str) -> None:
    fake = Spoiled(keys_member=member)
    kid = fake.key.kid
    never = KeySet(fake.get_keys)
    assert never.refresh() is False and never.keys_for(kid) == ()
    # A key set that is held stays held.
    fake.keys_member = None
    keys = KeySet(fake.get_keys)
    assert keys.refresh() is True
    fake.keys_member = member
    assert keys.refresh() is False
    assert [key["kid"] for key in keys.keys_for(kid)] == [kid]


@within
def test_classbeats_answers_within_the_limits(site: Site, fake: Spoiled, member: str) -> None:
    fake.answer_member = fake.keys_member = member
    assert KeySet(fake.get_keys).refresh() is True
    assert _come_back(site, fake) == "/classes"


# --- a passkey's client data -------------------------------------------------------------------


def _spoil_client_data(monkeypatch: pytest.MonkeyPatch, member: str) -> None:
    """What the software authenticator signs has one more member."""
    whole = passkeyhelp._client_data  # pyright: ignore[reportPrivateUsage]

    def spoiled(kind: str, challenge: str, origin: str) -> bytes:
        return with_member(whole(kind, challenge, origin).decode(), member).encode()

    monkeypatch.setattr(passkeyhelp, "_client_data", spoiled)


# The body's own model takes 4096 characters of it, so the largest text is short of this.
SMALL_ENOUGH = {name: m for name, m in BEYOND_SMALL.items() if len(m) < 2500}


@pytest.mark.parametrize("member", SMALL_ENOUGH.values(), ids=SMALL_ENOUGH)
def test_a_passkeys_client_data(site: Site, monkeypatch: pytest.MonkeyPatch, member: str) -> None:
    site.follower(EMAIL)
    owner = site.link_sign_in(EMAIL)
    authenticator = Authenticator()
    assert passkeyhelp.register(owner, authenticator).status_code == 201

    def refused_sign_in() -> int:
        before = _hits(site)
        answer = passkeyhelp.sign_in(site.browser(raise_errors=False), authenticator)
        assert (answer.status_code, answer.json()) == (401, {"error": "sign_in_refused"})
        return _hits(site) - before

    with monkeypatch.context() as patch:
        _spoil_client_data(patch, '"crossOrigin2": 1, "challenge": "AA"')
        ordinary = refused_sign_in()
    _spoil_client_data(monkeypatch, member)
    assert refused_sign_in() == ordinary
    answer = passkeyhelp.register(owner, Authenticator())
    assert (answer.status_code, answer.json()) == (400, {"error": "passkey_refused"})


@within
def test_a_passkeys_client_data_within_the_limits(
    site: Site, monkeypatch: pytest.MonkeyPatch, member: str
) -> None:
    _spoil_client_data(monkeypatch, member)
    site.follower(EMAIL)
    authenticator = Authenticator()
    assert passkeyhelp.register(site.link_sign_in(EMAIL), authenticator).status_code == 201
    assert passkeyhelp.sign_in(site.browser(), authenticator).status_code == 200


# --- live messages and the live routes' bodies -------------------------------------------------


@pytest.mark.parametrize(
    "member",
    [*BEYOND_SMALL.values(), '"x": 1.5', '"x": ' + "[" * 15_000],
    ids=[*BEYOND_SMALL, "fraction", "deep_as_can_be"],
)
def test_a_live_message(live: Any, member: str) -> None:
    started = live.session()
    phone = live.controller(started)
    with live.joined(started.host_token, None) as host, live.joined(phone) as one:
        assert recv(host)["type"] == "controller_joined"
        host.send_text(with_member(json.dumps({"v": 1, "type": "end"}), member))
        host.send_json(companion_state())  # the probe: the next thing the phone gets
        assert recv(one) == companion_state()
        assert live.hub.dropped["not_a_message"] == 1


@beyond
def test_a_live_hello_and_the_live_bodies(live: Any, member: str) -> None:
    started = live.session()
    with live.connect(None) as ws:
        ws.send_text(with_member(json.dumps(hello(started.host_token)), member)[:1024])
        assert closed(ws) == 4401
    body = {"session": started.join_code, "nickname": "Sam"}
    for path in ("/api/live/join", "/api/live/control"):
        answer = live.client.post(
            path,
            content=with_member(json.dumps(body), member),
            headers={"Content-Type": "application/json"},
        )
        assert (answer.status_code, answer.json()) == (422, {"error": "invalid_request"})


def test_every_live_example_of_the_contract_is_read_as_before() -> None:
    examples = sorted((SCHEMA / "examples").glob("*/valid/*.json"))
    assert examples
    for example in examples:
        text = example.read_text(encoding="utf-8")
        assert decode(text) == json.loads(text), example


# --- bodies the web framework reads ------------------------------------------------------------


@pytest.mark.parametrize("path", [sh.EXCHANGE, "/api/pairing/start", passkeyhelp.SIGN_IN])
def test_a_deep_body_the_framework_reads_has_an_answer(site: Site, path: str) -> None:
    app: Browser = site.browser(raise_errors=False)
    for text in ("[" * 16_000, "[" * 8_000 + "]" * 8_000):
        answer = app.post(path, content=text.encode(), headers={"Content-Type": "application/json"})
        assert answer.status_code in (400, 422)
