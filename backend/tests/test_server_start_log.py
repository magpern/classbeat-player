"""What the server writes about its own start and end: enough to correct it, and no value of a
setting or a secret file. Started as in the image (tests/serverhelp.py)."""

from __future__ import annotations

import socket
import threading
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import pytest

from tests.serverhelp import Server, running, started

SECRET = "sEcretWord"


def _ended(server: Server) -> str:
    assert server.wait_end() != 0
    output = server.output()
    assert server.password not in output and SECRET not in output
    return output


def test_the_start_and_the_end_are_written(tmp_path: Path) -> None:
    with running(tmp_path) as server:
        output = server.stop()
    for line in (
        "Started server process",
        "Application startup complete.",
        "Uvicorn running on",
        "Shutting down",
        "Application shutdown complete.",
        "Finished server process",
    ):
        assert line in output


def test_a_port_that_is_taken_is_named_as_the_reason(tmp_path: Path) -> None:
    with socket.create_server(("127.0.0.1", 0)) as taken:
        with started(tmp_path, PORT=str(taken.getsockname()[1])) as server:
            assert "port not opened: Address already in use" in _ended(server)


def test_a_start_that_fails_names_the_error_and_its_place(tmp_path: Path) -> None:
    with started(tmp_path, FAULTY_START="1") as server:
        output = _ended(server)
    assert "the app's own start or end failed" in output
    assert "RuntimeError" in output and "in no_pool" in output
    assert "Application startup failed. Exiting." in output


def test_an_app_that_cannot_be_made_names_the_error_its_cause_and_place(tmp_path: Path) -> None:
    with started(tmp_path, FAULTY_MAKE="1") as server:
        last = _ended(server).splitlines()[-1]
    assert "the app could not be made" in last
    assert "TypeError" in last and "caused by KeyError" in last and "in no_app" in last


def test_a_refused_setting_is_the_last_line(tmp_path: Path) -> None:
    with started(tmp_path, PLAYER_LOG_LEVEL=SECRET) as server:
        assert "PLAYER_LOG_LEVEL must be one of" in _ended(server).splitlines()[-1]


@pytest.mark.parametrize(
    "url",
    [
        f"postgresql://player_app:{SECRET}%zz@127.0.0.1:1/player",
        f"postgresql://player_app:{SECRET}@[::1/player",
        f"postgresql://player_app:x@{SECRET}@127.0.0.1:1/player",
        f"postgresql://player_app:{SECRET}/x@127.0.0.1:1/player",
        f"postgresql://player_app:1/{SECRET}@127.0.0.1:1/player",
        f"postgresql://player_app:x@127.0.0.1:1/player?{SECRET}",
    ],
)
def test_a_database_address_that_cannot_be_read_stops_the_start(tmp_path: Path, url: str) -> None:
    with started(tmp_path, DIRECT_URL=url) as server:
        assert "PLAYER_DATABASE_URL cannot be read" in _ended(server).splitlines()[-1]


@pytest.mark.parametrize("host", ["[::1", "db:port", "db/other@", "a b"])
def test_a_database_host_that_cannot_be_read_stops_the_start(tmp_path: Path, host: str) -> None:
    with started(tmp_path, PLAYER_DB_HOST=host) as server:
        last = _ended(server).splitlines()[-1]
        assert "PLAYER_DATABASE_URL cannot be read" in last and "PLAYER_DB_HOST" in last


def test_a_password_file_that_is_no_text_is_named(tmp_path: Path) -> None:
    with started(tmp_path, PASSWORD_HEX="78ff79") as server:
        output = _ended(server)
    assert "cannot read the password file: " in output and "player_app_password" in output
    assert "0xff" not in output and "Traceback" not in output


@contextmanager
def _refusing_database(code: str, message: str) -> Generator[int]:
    """Answers every connection as PostgreSQL does when it refuses a sign-in."""
    fields = f"SFATAL\0VFATAL\0C{code}\0M{message}\0\0".encode()
    refusal = b"E" + (len(fields) + 4).to_bytes(4) + fields
    listener = socket.create_server(("127.0.0.1", 0))

    def serve() -> None:
        while True:
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            with conn:
                # SSLRequest and GSSENCRequest are 8 bytes long and are answered with "N".
                while (got := conn.recv(4096)) and len(got) == 8:
                    conn.sendall(b"N")
                conn.sendall(refusal)

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    try:
        yield int(listener.getsockname()[1])
    finally:
        listener.shutdown(socket.SHUT_RDWR)
        listener.close()
        thread.join(5)


def _pool_line(server: Server, kind: str) -> None:
    wanted = f"error connecting in 'pool-1': {kind}\""
    assert server.wait_for(lambda text: wanted in text), server.output()[-2000:]
    output = server.output()
    assert server.password not in output and SECRET not in output


def test_a_database_that_refuses_the_connection(tmp_path: Path) -> None:
    with running(tmp_path) as server:
        _pool_line(server, "connection refused")


def test_a_database_name_that_does_not_resolve(tmp_path: Path) -> None:
    with running(tmp_path, NO_NAMES="1", PLAYER_DB_HOST=SECRET + ".example.test") as server:
        _pool_line(server, "host name not resolved")


@pytest.mark.parametrize(
    ("code", "message", "kind"),
    [
        ("28P01", f'password authentication failed for user "{SECRET}"', "sign-in refused"),
        ("28000", f'no pg_hba.conf entry for host "{SECRET}"', "sign-in refused"),
        ("3D000", f'database "{SECRET}" does not exist', "other (OperationalError)"),
    ],
)
def test_a_database_that_refuses_the_sign_in(
    tmp_path: Path, code: str, message: str, kind: str
) -> None:
    with _refusing_database(code, message) as port:
        with running(tmp_path, PLAYER_DB_HOST=f"127.0.0.1:{port}") as server:
            _pool_line(server, kind)
