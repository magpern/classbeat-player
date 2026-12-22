"""Migration 0018 (#1135): from the schema before it, on a database of its own. Only
`auth_collect_pairing`'s answer changes: its owner, settings and rights, and every policy, stay.
And the backend and the database one version apart, in both directions."""

from __future__ import annotations

import secrets
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Final, LiteralString, cast

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from player_backend.db.executor import SQL_DIR, SQL_FILES, connect
from player_backend.db.executor._query import registered_text  # pyright: ignore[reportPrivateUsage]
from player_backend.db.migrate import apply_migrations, sha256
from player_backend.db.queries import migrations as q
from tests import pairhelp
from tests.dbhelp import Conn
from tests.pairhelp import DEVICE, bearer
from tests.sitehelp import running_site

MIGRATION: Final = "0018_pairing_account_id.sql"
UPGRADE_DB: Final = "player_test_upgrade"
EMAIL = "rider@example.test"
SIGNATURE: Final = "player.auth_collect_pairing(bytea,bytea,player.client_info)"

# What the backend before this change sends (db/queries/pairing.py at migration 0017).
OLD_COLLECT: Final = (
    "SELECT state, email "
    "FROM player.auth_collect_pairing(%s, %s, ROW(%s::cidr, %s)::player.client_info)"
)

# Everything of the function but its body and its result.
RIGHTS: Final = (
    "SELECT p.proowner::regrole::text, p.prosecdef, p.proconfig, "
    "ARRAY(SELECT a.grantee::regrole::text || ':' || a.privilege_type || ':' "
    "|| a.grantor::regrole::text || ':' || a.is_grantable FROM aclexplode(p.proacl) a ORDER BY 1), "
    "pg_get_function_identity_arguments(p.oid), l.lanname, p.provolatile, p.proisstrict, "
    "p.proleakproof, p.proparallel, p.procost, p.prorows "
    "FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = %s::regprocedure"
)
RESULT: Final = "SELECT pg_get_function_result(%s::regprocedure)"

# Row-level security, every right on a table or a schema, and every other function.
AROUND: Final[tuple[LiteralString, ...]] = (
    "SELECT * FROM pg_policies ORDER BY schemaname, tablename, policyname",
    "SELECT oid::regclass::text, relrowsecurity, relforcerowsecurity, relacl::text "
    "FROM pg_class WHERE relnamespace = 'player'::regnamespace ORDER BY 1",
    "SELECT nspname, nspacl::text FROM pg_namespace WHERE nspname LIKE 'player%' ORDER BY 1",
    "SELECT oid::regprocedure::text, prosrc, proacl::text FROM pg_proc "
    "WHERE pronamespace = 'player'::regnamespace AND proname <> 'auth_collect_pairing' ORDER BY 1",
)


@dataclass(frozen=True)
class Before:
    """A database without migration 0018."""

    su: str
    owner: str
    app: str


def _on(url: str, dbname: str) -> str:
    params = {k: str(v) for k, v in conninfo_to_dict(url).items() if v is not None}
    return make_conninfo("", **{**params, "dbname": dbname})


@pytest.fixture
def before(db_url: str, owner_url: str, app_url: str) -> Iterator[Before]:
    name = sql.Identifier(UPGRADE_DB)
    drop = sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(name)
    with psycopg.connect(db_url, autocommit=True) as admin:
        admin.execute(drop)
        try:
            # As db/init/10-roles.sql leaves the database; the roles are the server's.
            admin.execute(sql.SQL("CREATE DATABASE {} OWNER player_owner").format(name))
            admin.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(name))
            admin.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO player_app").format(name))
            urls = Before(*(_on(url, UPGRADE_DB) for url in (db_url, owner_url, app_url)))
            with psycopg.connect(urls.owner, autocommit=True) as owner:
                owner.execute(cast(LiteralString, registered_text(q.LEDGER)))
                # Every migration but 0018: the schema before it, whatever is added later.
                for number, file in enumerate(SQL_FILES, 1):
                    if file == MIGRATION:
                        continue
                    body = (SQL_DIR / file).read_text(encoding="utf-8")
                    with owner.transaction():
                        owner.execute(cast(LiteralString, body))
                        owner.execute(
                            "INSERT INTO player_meta.schema_migrations (version, name, sha256) "
                            "VALUES (%s, %s, %s)",
                            (number, file, sha256(body)),
                        )
            yield urls
        finally:
            admin.execute(drop)


def _upgrade(before: Before) -> None:
    with connect(before.owner) as db:
        assert apply_migrations(db) == [MIGRATION]
        assert apply_migrations(db) == []


def _around(su: Conn) -> list[list[tuple[object, ...]]]:
    return [su.execute(statement).fetchall() for statement in AROUND]


def test_only_the_functions_answer_changes(before: Before) -> None:
    with psycopg.connect(before.su, autocommit=True) as su:
        rights = su.execute(RIGHTS, (SIGNATURE,)).fetchone()
        around = _around(su)
        assert su.execute(RESULT, (SIGNATURE,)).fetchone() == ("TABLE(state text, email text)",)
        _upgrade(before)
        assert su.execute(RESULT, (SIGNATURE,)).fetchone() == (
            "TABLE(state text, email text, account_id uuid)",
        )
        assert su.execute(RIGHTS, (SIGNATURE,)).fetchone() == rights
        assert _around(su) == around
    assert rights is not None
    assert rights[:4] == (
        "player_auth",
        True,
        ["search_path=pg_catalog, player, pg_temp"],
        ["player_app:EXECUTE:player_auth:false", "player_auth:EXECUTE:player_auth:false"],
    )


def test_the_new_backend_on_the_old_database_gives_no_token_and_loses_no_pairing(
    before: Before,
) -> None:
    with running_site(before.app, before.su) as site:
        site.allow(EMAIL)
        browser = site.sign_in(EMAIL)
        # A device paired already keeps working, and learns its account's id: that answer needs
        # nothing from the migration.
        row = site.su.execute("SELECT id FROM player.accounts").fetchone()
        assert row is not None
        paired = "cbp_dev_" + secrets.token_urlsafe(32)
        site.su.execute(
            "INSERT INTO player.devices (account_id, token_hash, name, platform, version) "
            "VALUES (%s, sha256(convert_to(%s, 'UTF8')), 'Old PC', 'linux', '1.0')",
            (row[0], paired),
        )
        app = pairhelp.app_client(site, raise_errors=False)
        assert app.get(DEVICE, headers=bearer(paired)).json()["account_id"] == str(row[0])

        # The poll that would collect fails before the function runs: a 500, which every app
        # takes as "try again", with no device made and the approval kept.
        pairing = pairhelp.start(site, app)
        assert pairhelp.approve(browser, pairing).status_code == 200
        failed = pairhelp.poll(pairing)
        assert failed.status_code == 500 and "device_token" not in failed.text
        assert site.su.execute("SELECT state FROM player.pairings").fetchall() == [("approved",)]
        assert site.su.execute("SELECT count(*) FROM player.devices").fetchone() == (1,)

        # The same pairing completes once the migration has run, with the server left running.
        _upgrade(before)
        collected = pairhelp.poll(pairing)
        assert collected.status_code == 200, collected.text
        assert collected.json()["account_id"] == str(row[0])
        assert app.get(DEVICE, headers=bearer(paired)).json()["account_id"] == str(row[0])


def test_the_old_backend_on_the_new_database_still_pairs(before: Before) -> None:
    def h() -> bytes:
        return secrets.token_bytes(32)

    code = h()
    with (
        psycopg.connect(before.su, autocommit=True) as su,
        psycopg.connect(before.app, autocommit=True) as old,
    ):
        su.execute(
            "WITH a AS (INSERT INTO player.accounts (email, passkey_user_handle) "
            "VALUES (%s, %s) RETURNING id) "
            "INSERT INTO player.pairings (device_code_hash, user_code_hash, platform, version, "
            "expires_at, state, account_id, device_name) "
            "SELECT %s, %s, 'linux', '1.0', now() + interval '10 minutes', 'approved', id, 'PC' "
            "FROM a",
            (EMAIL, h(), code, h()),
        )
        # A connection and a prepared statement from before the migration, as a server that was
        # left running holds them, and then a new connection.
        poll = (h(), h(), None, "Other")
        assert old.execute(OLD_COLLECT, poll, prepare=True).fetchall() == [("expired_token", None)]
        _upgrade(before)
        assert old.execute(OLD_COLLECT, poll, prepare=True).fetchall() == [("expired_token", None)]
        with psycopg.connect(before.app, autocommit=True) as fresh:
            collected = fresh.execute(OLD_COLLECT, (code, h(), None, "Other")).fetchall()
        assert collected == [("ok", EMAIL)]
        assert su.execute("SELECT count(*) FROM player.devices").fetchone() == (1,)
