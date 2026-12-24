"""What the running server writes: no query string, whatever the request was, and still what the
operator needs (the start, the errors with their cause). The server is started by the image's own
entrypoint (tests/serverhelp.py), and its whole output is searched, stdout and stderr."""

from __future__ import annotations

import socket
from collections.abc import Iterator
from pathlib import Path

import pytest

from player_backend.live_limit_policy import WAITING_FOR_HELLO
from tests.serverhelp import (
    UPGRADE,
    WS,
    Server,
    closing,
    first_line,
    handshake,
    request,
    running,
)

MARK = "markedquery"
# A query's start, and what stands for it once, twice or three times encoded.
CUTS = ("%3F", "%3f", "%253F", "%25253F", "%23", "%2523", "%26", ";", "&")


# The second run has the debug lines of uvicorn and websockets too: they hold whole requests.
RUNS = {"info": ("INFO", ()), "trace": ("DEBUG", ("--log-level", "trace"))}


@pytest.fixture(scope="module", params=RUNS)
def server(
    request: pytest.FixtureRequest, tmp_path_factory: pytest.TempPathFactory
) -> Iterator[Server]:
    level, flags = RUNS[request.param]
    with running(tmp_path_factory.mktemp("server"), *flags, PLAYER_LOG_LEVEL=level) as started:
        yield started


@pytest.fixture(autouse=True)
def fresh(request: pytest.FixtureRequest) -> None:
    """Each test reads what the shared server wrote since the test began."""
    if "server" in request.fixturenames:
        request.getfixturevalue("server").forget()


def _wrote(server: Server, *wanted: str) -> str:
    """The output, once a line holds all of `wanted`; no part of it holds the mark."""

    def written(text: str) -> bool:
        return any(all(want in line for want in wanted) for line in text.splitlines())

    assert server.wait_for(written), f"no line with {wanted}: {server.output()[-3000:]}"
    output = server.output()
    assert [line for line in output.splitlines() if MARK in line] == []
    return output


def _settled(server: Server, name: str) -> None:
    """Nothing written up to a request made now holds the mark."""
    assert " 404 " in server.ask(closing(f"/settled-{name}"))
    _wrote(server, f"/settled-{name}")


@pytest.mark.parametrize(
    "path",
    ["/", "/play", "/control", "/j", "/healthz", "/nowhere", "/api/site/me", "/api/player/classes"],
)
@pytest.mark.parametrize("method", ["GET", "HEAD", "POST"])
def test_a_request(server: Server, path: str, method: str) -> None:
    assert server.ask(closing(f"{path}?q={MARK}", method=method)).startswith("HTTP/1.1 ")
    absolute = closing(f"http://x{path}?q={MARK}", method=method)
    assert server.ask(absolute).startswith("HTTP/1.1 ")
    _wrote(server, "player_backend.access", f'"path":"{path}"', method)


def test_an_accepted_handshake(server: Server) -> None:
    with server.open(handshake(f"{WS}?q={MARK}")) as conn:
        assert " 101 " in first_line(conn)
    _wrote(server, WS, "accepted")


def test_a_handshake_refused_by_the_limits(server: Server) -> None:
    waiting: list[socket.socket] = []
    try:
        for _ in range(WAITING_FOR_HELLO):
            waiting.append(server.open(handshake(f"{WS}?q={MARK}")))
            assert " 101 " in first_line(waiting[-1])
        assert " 403 " in server.ask(handshake(f"{WS}?q={MARK}"))
    finally:
        for conn in waiting:
            conn.close()
    _wrote(server, WS, "403")


@pytest.mark.parametrize("cut", CUTS)
def test_a_handshake_with_an_encoded_query(server: Server, cut: str) -> None:
    assert " 403 " in server.ask(handshake(f"{WS}{cut}q={MARK}"))
    _wrote(server, f'{WS}\\" 403')


def test_a_handshake_to_a_path_no_route_has(server: Server) -> None:
    for path in ("/api/live/other", "/api/live/%01", "/api/live/other%3Fq=" + MARK):
        assert " 403 " in server.ask(handshake(f"{path}?q={MARK}"))
    _wrote(server, "/api/live/other", "403")


@pytest.mark.parametrize(
    "headers",
    [
        UPGRADE.replace("Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n", ""),
        UPGRADE.replace("dGhlIHNhbXBsZSBub25jZQ==", "short"),
        UPGRADE.replace("Version: 13", "Version: 7"),
        UPGRADE + "Sec-WebSocket-Extensions: ;;\r\n",
        UPGRADE.replace("websocket\r\n", "h2c\r\n"),
    ],
    ids=["no key", "bad key", "version", "extensions", "other upgrade"],
)
def test_a_malformed_handshake(server: Server, headers: str) -> None:
    assert server.ask(handshake(f"{WS}?q={MARK}", headers=headers)).startswith("HTTP/1.1 ")
    _settled(server, "handshake")


def test_a_handshake_broken_off(server: Server) -> None:
    whole = handshake(f"{WS}?q={MARK}")
    for sent in (whole, whole[:-2], whole[: whole.index("Sec-")], whole[: whole.index(MARK) + 11]):
        server.open(sent).close()
    # Accepted, then something that is no WebSocket frame.
    with server.open(handshake(f"{WS}?q={MARK}")) as conn:
        assert " 101 " in first_line(conn)
        conn.sendall(f"GET /?q={MARK} HTTP/1.1\r\n\r\n".encode())
        while conn.recv(4096):
            pass
    _settled(server, "broken-off")


@pytest.mark.parametrize(
    "data",
    [
        f"GET /healthz?q={MARK} HTTP/9.9\r\nHost: x\r\n\r\n",
        f"GET /healthz?q={MARK}\r\n\r\n",
        f"GET /healthz?q={MARK} and more HTTP/1.1\r\nHost: x\r\n\r\n",
        f"GET /healthz?q={MARK} HTTP/1.1\r\nHost: x\r\nno header\r\n\r\n",
        f"GET /healthz?q={MARK} HTTP/1.1\r\n\r\n",
        f"GET /healthz?q=\xff{MARK} HTTP/1.1\r\nHost: x\r\n\r\n",
        f"\x16\x03\x01{MARK}\r\n\r\n",
        f"?{MARK}\r\n\r\n",
        request(f"/healthz?q={MARK}", method="POST", extra="Transfer-Encoding: chunked\r\n")
        + f"{MARK}\r\n",
        *(closing(f"/healthz?q={MARK}", host=host) for host in ("[", "x?", "x#", "x/y", "")),
        *(closing(f"/healthz{cut}q={MARK}") for cut in CUTS),
        closing(f"/healthz?q={MARK}", method=MARK),
        closing(f"/healthz?q={MARK}#{MARK}"),
    ],
)
def test_a_malformed_request(server: Server, data: str) -> None:
    server.ask(data)
    _settled(server, "malformed")


@pytest.mark.parametrize(
    ("query", "error"),
    [("before=1", ["ValueError"]), ("after=1", ["RuntimeError", "ValueError"])],
)
def test_an_error_of_the_live_connection_names_its_cause(
    server: Server, query: str, error: list[str]
) -> None:
    server.ask(handshake(f"{WS}?{query}&q={MARK}"))
    _wrote(server, "Exception in ASGI application", *error, "faulty_serve", "ERROR")


def test_an_error_of_a_request_names_its_cause(server: Server) -> None:
    assert " 500 " in server.ask(closing(f"/fault/{MARK}?q={MARK}"))
    _wrote(server, "Exception in ASGI application", "ValueError", "faulty_headers_for", "ERROR")


@pytest.mark.parametrize(
    ("query", "wanted"),
    [
        ("warning=1", ("UserWarning at faults/sitecustomize.py", "WARNING")),
        ("thread=1", ("thread", "ValueError", "in fail", "ERROR")),
    ],
)
def test_a_warning_and_a_thread_that_ends(
    server: Server, query: str, wanted: tuple[str, ...]
) -> None:
    server.ask(handshake(f"{WS}?{query}&q={MARK}"))
    _wrote(server, "player_backend.process", *wanted)


def test_the_debug_lines_of_the_server_are_reduced(tmp_path: Path) -> None:
    level, flags = RUNS["trace"]
    with running(tmp_path, *flags, PLAYER_LOG_LEVEL=level) as server:
        extra = UPGRADE + f"X-Other: {MARK}\r\n"
        with server.open(handshake(f"{WS}?q={MARK}", headers=extra)) as conn:
            assert " 101 " in first_line(conn)
        assert " 200 " in server.ask(closing(f"/healthz?q={MARK}"))
        for source in ("server.py", "protocol.py", "message_logger.py", "h11_impl.py"):
            _wrote(server, '"level":"', "line not shown, from " + source)


def test_an_error_of_the_event_loop_names_its_cause(server: Server) -> None:
    server.ask(handshake(f"{WS}?callback=1&q={MARK}"))
    _wrote(server, "asyncio", "ValueError", "in fail", "ERROR")
