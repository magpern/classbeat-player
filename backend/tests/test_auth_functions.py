"""Every SECURITY DEFINER function has its body (no stub is left); the purge works."""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import LiteralString, cast

import pytest
from psycopg import errors

from tests.dbhelp import Conn, as_role
from tests.guards.adr0002 import SECURITY_DEFINER_FUNCTIONS

# Given their bodies by migration 0004 (tests/test_login_functions.py and the site tests), by
# migration 0006 (tests/test_pairing_functions.py, tests/test_device_functions.py) and by
# migration 0008 (tests/test_source_functions.py) and by migration 0011
# (tests/test_passkey_functions.py and the passkey tests) and by migration 0013
# (tests/test_live_check_functions.py) and by migration 0014 (tests/test_classbeat_functions.py).
IMPLEMENTED = {
    "auth_enter_session",
    "auth_request_login",
    "auth_complete_login",
    "rate_limit_hit",
    "auth_start_pairing",
    "auth_find_pairing",
    "auth_decide_pairing",
    "auth_collect_pairing",
    "auth_enter_device",
    "auth_new_link_code",
    "auth_exchange_link_code",
    "auth_enter_source",
    "auth_new_login_challenge",
    "auth_passkey_for_login",
    "auth_complete_passkey",
    "auth_device_active",
    "auth_session_active",
    "auth_start_classbeat",
    "auth_take_classbeat",
    "auth_complete_classbeat",
    "auth_reauth_classbeat",
    "auth_classbeat_event",
}
STUB_TEXT = "is not implemented"
MIGRATION_0003 = (
    Path(__file__).resolve().parents[1]
    / "src"
    / "player_backend"
    / "db"
    / "migrations"
    / "0003_auth_functions.sql"
)
# One stub of migration 0003, the pattern a future SECURITY DEFINER function lands in.
STUB = re.compile(r"CREATE FUNCTION player\.auth_device_active\(.*?END \$\$;", re.DOTALL)


def _stubs(su: Conn) -> list[str]:
    """The `player` functions whose body is still a stub's."""
    rows = su.execute(
        "SELECT proname FROM pg_proc WHERE pronamespace = 'player'::regnamespace "
        "AND prosrc LIKE %s ORDER BY 1",
        ("%" + STUB_TEXT + "%",),
    ).fetchall()
    return [str(row[0]) for row in rows]


def test_every_function_has_its_body(su: Conn) -> None:
    # The list of ADR 0002 is complete: every function in it is accounted for above, and none
    # still raises its stub's error (migration 0003).
    #
    # A PR that adds a SECURITY DEFINER function as a stub first lists it in ADR 0002 and not in
    # IMPLEMENTED, so this test fails until its body lands; until then the stub must fail closed,
    # as `test_a_future_stub_fails_closed_and_is_found` shows for migration 0003's pattern.
    assert SECURITY_DEFINER_FUNCTIONS == IMPLEMENTED | {"auth_purge_expired"}
    assert _stubs(su) == []


def test_a_future_stub_fails_closed_and_is_found(su: Conn) -> None:
    """A stub made as migration 0003 made them raises for the app and changes nothing, and the
    check above finds it. The test's transaction is rolled back, so the stub never stays."""
    found = STUB.search(MIGRATION_0003.read_text(encoding="utf-8"))
    assert found is not None
    stub = found.group(0).replace("auth_device_active", "auth_future_check")
    su.execute(cast(LiteralString, stub))
    su.execute("REVOKE ALL ON FUNCTION player.auth_future_check(bytea) FROM PUBLIC")
    su.execute("GRANT EXECUTE ON FUNCTION player.auth_future_check(bytea) TO player_app")
    assert _stubs(su) == ["auth_future_check"]
    as_role(su, "player_app")
    with pytest.raises(errors.FeatureNotSupported), su.transaction():
        su.execute("SELECT player.auth_future_check(%s)", (b"\x00" * 32,))


def _account(su: Conn) -> uuid.UUID:
    row = su.execute(
        "INSERT INTO player.accounts (email, passkey_user_handle) "
        "VALUES ('p@example.test', decode(repeat('ab', 32), 'hex')) RETURNING id"
    ).fetchone()
    assert row is not None and isinstance(row[0], uuid.UUID)
    return row[0]


def _h() -> bytes:
    return uuid.uuid4().bytes * 2


def test_purge_removes_only_what_is_past_its_time(su: Conn) -> None:
    account = _account(su)
    su.execute(
        "INSERT INTO player.audit_events (account_id, event, occurred_at) VALUES "
        "(%s, 'old', now() - interval '181 days'), (%s, 'kept', now() - interval '179 days')",
        (account, account),
    )
    su.execute(
        "INSERT INTO player.sessions (account_id, token_hash, last_used_at, created_at) VALUES "
        "(%s, %s, now() - interval '15 days', now() - interval '20 days'),"
        "(%s, %s, now(), now() - interval '61 days'),"
        "(%s, %s, now(), now() - interval '30 days')",
        (account, _h(), account, _h(), account, _h()),
    )
    su.execute(
        "INSERT INTO player.devices (account_id, token_hash, name, platform, version, created_at,"
        " last_used_at, revoked_at) VALUES "
        "(%s, %s, 'revoked long ago', 'linux', '1', now() - interval '1 year', now() - interval"
        " '100 days', now() - interval '91 days'),"
        "(%s, %s, 'never used', 'linux', '1', now() - interval '25 hours', NULL, NULL),"
        "(%s, %s, 'in use', 'linux', '1', now() - interval '1 year', now(), NULL)",
        (account, _h(), account, _h(), account, _h()),
    )
    su.execute(
        "INSERT INTO player.login_links (link_hash, email, browser_hash, usable, expires_at) "
        "VALUES (%s, 'p@example.test', %s, true, now() - interval '1 second'),"
        "(%s, 'p@example.test', %s, true, now() + interval '1 minute')",
        (_h(), _h(), _h(), _h()),
    )
    as_role(su, "player_app")
    su.execute("SELECT player.auth_purge_expired()")
    su.execute("RESET ROLE")
    events = su.execute("SELECT event FROM player.audit_events").fetchall()
    assert events == [("kept",)]
    assert su.execute("SELECT count(*) FROM player.sessions").fetchone() == (1,)
    devices = su.execute("SELECT name FROM player.devices").fetchall()
    assert devices == [("in use",)]
    assert su.execute("SELECT count(*) FROM player.login_links").fetchone() == (1,)


def test_purge_needs_the_select_on_the_event_time(su: Conn) -> None:
    # The grant beyond ADR 0002's table: without it the retention delete is refused.
    su.execute("REVOKE SELECT (occurred_at) ON player.audit_events FROM player_auth")
    as_role(su, "player_app")
    with pytest.raises(errors.InsufficientPrivilege):
        su.execute("SELECT player.auth_purge_expired()")
