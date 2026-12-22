"""The account id a paired device gets (ADR 0002, section 6, "The account id"; #1135): both served
answers match `schema/pairing-api/v1`; the id is the account's own row id, stable and never
reused; a device gets only its own account's; and it proves nothing and is not logged."""

from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from jsonschema import Draft202012Validator

from player_backend.client_policy import ClientInfo
from player_backend.db import devices
from player_backend.db import pairing as pairing_access
from player_backend.db.context import AccountContext
from player_backend.db.executor import Pool
from player_backend.logging_setup import configure_logging
from tests import pairhelp
from tests.accounthelp import DELETE
from tests.pairhelp import DEVICE, TOKEN, bearer
from tests.routehelp import http_contexts
from tests.sitehelp import Browser, Site

A = "a@example.test"
B = "b@example.test"
CONTRACT = Path(__file__).resolve().parents[2] / "schema" / "pairing-api" / "v1"


def _valid(name: str, answer: httpx.Response) -> Any:
    """The answer's body, checked against the contract's schema `name`."""
    assert answer.status_code == 200, answer.text
    schema = json.loads((CONTRACT / f"{name}.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    body = answer.json()
    found = Draft202012Validator(schema).iter_errors(body)  # pyright: ignore[reportUnknownMemberType]
    errors = [e.message for e in found]
    assert errors == [], errors
    return body


def _row_id(site: Site, email: str) -> str:
    row = site.su.execute("SELECT id FROM player.accounts WHERE email = %s", (email,)).fetchone()
    assert row is not None and isinstance(row[0], uuid.UUID)
    return str(row[0])


def _signed_in(site: Site, email: str) -> Browser:
    site.allow(email)
    return site.sign_in(email)


def _collect(site: Site, browser: Browser, name: str = "Studio PC") -> httpx.Response:
    pairing = pairhelp.start(site)
    assert pairhelp.approve(browser, pairing, name).status_code == 200
    return pairhelp.poll(pairing)


def _own(site: Site, token: str) -> httpx.Response:
    return pairhelp.app_client(site).get(DEVICE, headers=bearer(token))


def test_both_answers_match_the_contract_and_carry_the_accounts_row_id(site: Site) -> None:
    paired = _valid("token", _collect(site, _signed_in(site, A)))
    own = _valid("device", _own(site, paired["device_token"]))
    assert paired["account_id"] == own["account_id"] == _row_id(site, A)
    assert paired["email"] == A and own["device"]["name"] == "Studio PC"


def test_the_pairing_answer_of_an_account_with_no_email_matches_the_contract(site: Site) -> None:
    browser = _signed_in(site, A)
    account_id = _row_id(site, A)
    site.su.execute("UPDATE player.accounts SET email = NULL WHERE id = %s", (account_id,))
    paired = _valid("token", _collect(site, browser))
    assert paired["email"] is None and paired["account_id"] == account_id
    assert _valid("device", _own(site, paired["device_token"]))["account_id"] == account_id


def test_a_poll_that_gives_no_token_carries_no_account_id(site: Site) -> None:
    browser = _signed_in(site, A)
    account_id = _row_id(site, A)
    pairing = pairhelp.start(site)
    denied = pairhelp.start(site)
    answers = [pairhelp.poll(pairing)]  # authorization_pending
    assert pairhelp.approve(browser, pairing).status_code == 200
    answers.append(pairhelp.poll(pairing))  # slow_down, already approved
    assert pairhelp.deny(browser, denied).status_code == 200
    answers.append(pairhelp.poll(denied))  # access_denied: the row names the account
    pairhelp.wait_for_next_poll(site)
    assert pairhelp.poll(pairing).status_code == 200
    answers.append(pairhelp.poll(pairing))  # expired_token: used up
    codes = ["authorization_pending", "slow_down", "access_denied", "expired_token"]
    assert [answer.json() for answer in answers] == [{"error": code} for code in codes]
    assert all(account_id not in answer.text for answer in answers)


def test_an_answer_with_no_id_from_the_database_gives_no_token(
    site: Site, monkeypatch: pytest.MonkeyPatch
) -> None:
    browser = _signed_in(site, A)

    def without_id(
        pool: Pool, *, device_code_hash: bytes, device_token_hash: bytes, client: ClientInfo
    ) -> tuple[object, object, object]:
        return "ok", A, None

    monkeypatch.setattr(pairing_access, "collect", without_id)
    answer = _collect(site, browser)
    assert answer.status_code == 400 and answer.json() == {"error": "expired_token"}


def test_the_id_is_the_same_for_every_device_and_after_the_email_changes(site: Site) -> None:
    browser = _signed_in(site, A)
    first = _collect(site, browser, "One").json()
    second = _collect(site, browser, "Two").json()
    account_id = first["account_id"]
    assert second["account_id"] == account_id
    site.su.execute("UPDATE player.accounts SET email = 'new@example.test' WHERE email = %s", (A,))
    third = _collect(site, browser, "Three").json()
    assert (third["email"], third["account_id"]) == ("new@example.test", account_id)
    for paired in (first, second, third):
        assert _own(site, paired["device_token"]).json()["account_id"] == account_id


def test_an_account_made_again_with_the_same_email_has_another_id(site: Site) -> None:
    browser = _signed_in(site, A)
    before = _collect(site, browser).json()
    assert browser.post(DELETE, json={"confirm": A}).status_code == 204
    after = _collect(site, site.sign_in(A)).json()
    assert after["email"] == before["email"] == A
    assert after["account_id"] == _row_id(site, A) != before["account_id"]
    # The device of the deleted account does not learn, or join, the new one.
    gone = _own(site, before["device_token"])
    assert gone.status_code == 401 and gone.json() == {"error": "token_unknown"}


def test_a_device_gets_only_its_own_accounts_id_whatever_it_sends(site: Site) -> None:
    a_browser, b_browser = _signed_in(site, A), _signed_in(site, B)
    a_id, b_id = _row_id(site, A), _row_id(site, B)
    assert a_id != b_id
    a_token = _collect(site, a_browser).json()["device_token"]
    b_token = _collect(site, b_browser).json()["device_token"]
    app = pairhelp.app_client(site)
    # The other account's id, sent every way a request can carry it, changes nothing.
    query = f"?account_id={b_id}"
    headers = {"X-Account-Id": b_id, "Account-Id": b_id}
    own = _valid("device", app.get(DEVICE + query, headers={**bearer(a_token), **headers}))
    assert own["account_id"] == a_id
    assert _own(site, b_token).json()["account_id"] == b_id
    pairing = pairhelp.start(site)
    assert pairhelp.approve(a_browser, pairing, "Next").status_code == 200
    body = {"device_code": pairing.device_code, "account_id": b_id}
    paired = _valid("token", app.post(TOKEN + query, json=body, headers=headers))
    assert (paired["email"], paired["account_id"]) == (A, a_id)


def test_each_accounts_pairing_and_device_answers_carry_its_own_id(site: Site) -> None:
    emails = [A, B, "c@example.test"]
    browsers = {email: _signed_in(site, email) for email in emails}
    ids = {email: _row_id(site, email) for email in emails}
    assert len(set(ids.values())) == len(emails)
    # The middle account, then the first, then the last, so neither the oldest nor the newest
    # account's id (nor the first or last one paired) can pass for every answer.
    for email in (B, A, "c@example.test", B):
        paired = _valid("token", _collect(site, browsers[email]))
        assert (paired["email"], paired["account_id"]) == (email, ids[email])
        own = _valid("device", _own(site, paired["device_token"]))
        assert own["account_id"] == ids[email]


def test_a_revoked_device_gets_no_id(site: Site) -> None:
    browser = _signed_in(site, A)
    paired = _collect(site, browser).json()
    listed = browser.get(pairhelp.DEVICES).json()["devices"]
    assert browser.delete(f"{pairhelp.DEVICES}/{listed[0]['id']}").status_code == 204
    refused = _own(site, paired["device_token"])
    assert refused.status_code == 401 and refused.json() == {"error": "token_revoked"}


@pytest.mark.parametrize("ending", ["revoked", "account deleted"])
def test_a_device_that_ends_while_it_asks_gets_no_id(
    site: Site, monkeypatch: pytest.MonkeyPatch, ending: str
) -> None:
    paired = _collect(site, _signed_in(site, A)).json()
    token, account_id = paired["device_token"], paired["account_id"]
    # Used just now, so the request below writes no "last used" and holds no lock on the row.
    assert _own(site, token).status_code == 200
    real = devices.own_device
    ended: list[AccountContext] = []

    def ends_first(context: AccountContext) -> devices.DeviceInfo | None:
        """The token has been accepted; the change is committed before the row is read."""
        if ending == "revoked":
            site.su.execute("UPDATE player.devices SET revoked_at = now()")
        else:
            site.su.execute("DELETE FROM player.accounts WHERE id = %s", (account_id,))
        ended.append(context)
        return real(context)

    monkeypatch.setattr(devices, "own_device", ends_first)
    answer = _own(site, token)
    assert len(ended) == 1 and str(ended[0].account_id) == account_id
    assert answer.status_code == 404 and answer.json() == {"error": "not_found"}
    monkeypatch.undo()
    error = "token_revoked" if ending == "revoked" else "token_unknown"
    after = _own(site, token)
    assert after.status_code == 401 and after.json() == {"error": error}


def test_the_id_is_no_credential(site: Site) -> None:
    account_id = _collect(site, _signed_in(site, A)).json()["account_id"]
    app = pairhelp.app_client(site)
    for value in (account_id, account_id.replace("-", ""), "cbp_dev_" + account_id):
        refused = app.get(DEVICE, headers=bearer(value))
        assert refused.status_code == 401 and refused.json() == {"error": "invalid_token"}
        polled = app.post(TOKEN, json={"device_code": value})
        assert polled.status_code == 400 and polled.json() == {"error": "expired_token"}


def _names(dependant: Dependant) -> set[str]:
    """Every name of an input FastAPI reads for the route, the fields of its body included."""
    names: set[str] = set()
    for params in (
        dependant.path_params,
        dependant.query_params,
        dependant.header_params,
        dependant.cookie_params,
        dependant.body_params,
    ):
        for param in params:
            names |= {param.name, param.alias}
            names |= set(getattr(param.field_info.annotation, "model_fields", {}))
    for sub in dependant.dependencies:
        names |= _names(sub)
    return names


def test_no_route_takes_an_account_id(site: Site) -> None:
    seen: set[str] = set()
    for context in http_contexts(site.app):
        route = context.original_route
        assert isinstance(route, APIRoute)
        names = {name.lower().replace("-", "_") for name in _names(route.dependant)}
        assert not {name for name in names if "account_id" in name}, route.path
        seen |= names
    # The walk does see path parameters and the fields of a body.
    assert {"device_code", "device_id"} <= seen


def test_the_id_is_not_logged_or_mailed(
    site: Site, capsys: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture
) -> None:
    configure_logging("DEBUG")
    caplog.set_level(logging.DEBUG)
    browser = _signed_in(site, A)
    paired = _collect(site, browser).json()
    assert _own(site, paired["device_token"]).status_code == 200
    app = pairhelp.app_client(site)
    assert app.delete(DEVICE, headers=bearer(paired["device_token"])).status_code == 204
    assert _own(site, paired["device_token"]).status_code == 401
    captured = capsys.readouterr()
    logged = captured.out + captured.err + caplog.text
    assert DEVICE in logged and TOKEN in logged  # the requests did reach the log
    mails = " ".join(mail.subject + " " + mail.body for mail in site.mailer.sent)
    assert "A new device was paired" in mails
    account_id = uuid.UUID(paired["account_id"])
    for text in (logged, mails):
        assert str(account_id) not in text and account_id.hex not in text
