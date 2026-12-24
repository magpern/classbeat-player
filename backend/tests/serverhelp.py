"""Test helper: the server as it runs in the image, started by docker/backend-entrypoint.sh itself
with the flags written there, on a free loopback port and with a database address nothing answers
at. Its whole output is kept. Requests are sent as bytes, so a malformed one can be sent too.

`FAULTS` is loaded by the server's process (as `sitecustomize`): it makes requests whose query
says so fail inside the app, with errors that quote the address.
"""

from __future__ import annotations

import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path

ENTRYPOINT = Path(__file__).resolve().parents[2] / "docker" / "backend-entrypoint.sh"
BACKEND = Path(__file__).resolve().parents[1]
SITE = "https://player.example.test"
WS = "/api/live/ws"
UPGRADE = (
    "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n"
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
)
FAULTS = """
import asyncio
import os
import socket
import threading
import warnings

import player_backend.app as app
import player_backend.live.ws as ws

serve, headers_for = ws.serve, app.headers_for


def fail(address):
    raise ValueError("fault at " + address)


async def faulty_serve(hub, websocket, settings):
    address = str(websocket.url)
    if "before=1" in address:
        fail(address)
    if "callback=1" in address:
        asyncio.get_running_loop().call_soon(fail, address)
    if "warning=1" in address:
        warnings.warn("careful with " + address)
    if "thread=1" in address:
        threading.Thread(target=fail, args=(address,)).start()
    if "after=1" in address:
        await websocket.accept()
        try:
            fail(address)
        except ValueError as error:
            raise RuntimeError("again at " + address) from error
    await serve(hub, websocket, settings)


def faulty_headers_for(path, *rest):
    # Outside the app's own handling of errors: the server itself logs it.
    if path.startswith("/fault/"):
        fail("/fault?" + path.removeprefix("/fault/"))
    return headers_for(path, *rest)


def no_pool(*_):
    raise RuntimeError("no pool with " + os.environ["PLAYER_DATABASE_URL"])


def no_app(*_, **__):
    try:
        raise KeyError(os.environ["PLAYER_DATABASE_URL"])
    except KeyError as error:
        raise TypeError("no app with " + os.environ["PLAYER_DATABASE_URL"]) from error


def no_name(host, *_, **__):
    raise socket.gaierror(-2, "Name or service not known: " + str(host))


if "FAULTY_START" in os.environ:
    app.open_pool = no_pool
if "FAULTY_MAKE" in os.environ:
    app.create_app = no_app
if "NO_NAMES" in os.environ:
    socket.getaddrinfo = no_name  # no lookup leaves the machine
ws.serve, app.headers_for = faulty_serve, faulty_headers_for
"""


class Server:
    def __init__(self, process: subprocess.Popen[bytes], output: Path) -> None:
        self._process = process
        self._output = output
        self.port = 0
        self._seen = 0
        self.password = ""

    def output(self) -> str:
        """What was written since the last `forget`."""
        return self._output.read_bytes()[self._seen :].decode("utf-8", "replace")

    def forget(self) -> None:
        self._seen = self._output.stat().st_size

    def wait_for(self, check: Callable[[str], bool], seconds: float = 20.0) -> bool:
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if check(self.output()):
                return True
            time.sleep(0.05)
        return check(self.output())

    def wait_end(self) -> int:
        return self._process.wait(30)

    def stop(self) -> str:
        """Stops the server as Docker does and returns everything it wrote."""
        if self._process.poll() is None:
            self._process.send_signal(signal.SIGTERM)
        try:
            self._process.wait(30)
        finally:
            self._process.kill()
            self._process.wait()
        return self.output()

    def open(self, data: str) -> socket.socket:
        """A connection on which `data` was sent."""
        conn = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        conn.sendall(data.encode("latin-1"))
        return conn

    def ask(self, data: str) -> str:
        """The first line of the answer to `data` ("" when the server closes or waits for more)."""
        with self.open(data) as conn:
            return first_line(conn)


def first_line(conn: socket.socket) -> str:
    got = b""
    while b"\r\n" not in got:
        try:
            more = conn.recv(4096)
        except (ConnectionResetError, TimeoutError):
            break
        if not more:
            break
        got += more
    return got.split(b"\r\n", 1)[0].decode("latin-1")


def request(target: str, *, method: str = "GET", host: str = "x", extra: str = "") -> str:
    return f"{method} {target} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n"


def closing(target: str, **more: str) -> str:
    return request(target, extra="Connection: close\r\n", **more)


def handshake(target: str, *, headers: str = UPGRADE) -> str:
    return request(target, extra=headers)


@contextmanager
def started(tmp_path: Path, *flags: str, **env: str) -> Generator[Server]:
    """The entrypoint's `app` mode with `flags` after its own, on a free port unless `PORT` names
    one. With `DIRECT_URL` uvicorn is run without the entrypoint, with that database address.
    `PASSWORD_HEX` gives the password file's bytes."""
    mounted = tmp_path / "secrets"
    mounted.mkdir(exist_ok=True)
    password = secrets.token_hex(8)
    raw = bytes.fromhex(env.pop("PASSWORD_HEX", "")) or password.encode()
    (mounted / "player_app_password").write_bytes(raw)
    faults = tmp_path / "faults"
    faults.mkdir(exist_ok=True)
    (faults / "sitecustomize.py").write_text(FAULTS, encoding="utf-8")
    port = env.pop("PORT", "0")
    command = ["sh", str(ENTRYPOINT), "app"]
    if (url := env.pop("DIRECT_URL", None)) is not None:
        env["PLAYER_DATABASE_URL"] = url
        command = ["uvicorn", "--factory", "player_backend.app:app_from_env", "--no-access-log"]
    output = tmp_path / "output"
    settings = {
        "PATH": f"{Path(sys.executable).parent}{os.pathsep}{os.environ['PATH']}",
        "PYTHONPATH": str(faults),
        "PYTHONUNBUFFERED": "1",
        "PLAYER_SECRETS_MOUNT": str(mounted),
        "PLAYER_DB_HOST": "127.0.0.1:1",
        "PLAYER_SITE_ORIGIN": SITE,
    }
    with output.open("wb") as sink:
        # The later --host and --port win over the entrypoint's own; every other flag is its own.
        process = subprocess.Popen(
            [*command, "--host", "127.0.0.1", "--port", port, *flags],
            cwd=BACKEND,
            env=settings | env,
            stdin=subprocess.DEVNULL,
            stdout=sink,
            stderr=subprocess.STDOUT,
        )
    server = Server(process, output)
    server.password = password
    try:
        yield server
    finally:
        server.stop()


@contextmanager
def running(tmp_path: Path, *flags: str, **env: str) -> Generator[Server]:
    """The server, once it takes connections."""
    with started(tmp_path, *flags, **env) as server:
        at = re.compile(r"Uvicorn running on http://127\.0\.0\.1:(\d+)")
        assert server.wait_for(lambda text: at.search(text) is not None), server.output()
        found = at.search(server.output())
        assert found is not None
        server.port = int(found.group(1))
        yield server
