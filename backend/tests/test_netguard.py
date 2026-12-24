"""The network guard (tests/netguard.py) is on in every test: loopback only."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

from tests.netguard import NetworkRefused, is_loopback


def test_a_lookup_of_another_name_is_refused(network_guard: list[str]) -> None:
    with pytest.raises(NetworkRefused):
        socket.getaddrinfo("smtp.example.com", 465)
    with pytest.raises(NetworkRefused):
        socket.gethostbyname("smtp.example.com")
    assert network_guard == ["name lookup smtp.example.com"] * 2
    network_guard.clear()


def test_a_connect_past_loopback_is_refused(network_guard: list[str]) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        with pytest.raises(NetworkRefused):
            sock.connect(("192.0.2.1", 25))
        with pytest.raises(NetworkRefused):
            sock.connect_ex(("192.0.2.1", 25))
    # create_connection looks the address up first, and that is refused already.
    with pytest.raises(NetworkRefused):
        socket.create_connection(("192.0.2.1", 25), timeout=1)
    assert network_guard[:2] == ["connect 192.0.2.1"] * 2
    assert network_guard[2:] == ["name lookup 192.0.2.1"]
    network_guard.clear()


def test_a_client_that_reads_the_proxy_settings_asks_for_the_name_itself(
    network_guard: list[str],
) -> None:
    with pytest.raises(NetworkRefused, match="site.test"):
        httpx.get("https://site.test/")
    assert network_guard == ["name lookup site.test"]
    network_guard.clear()


def test_the_machines_proxy_is_taken_out_of_the_environment() -> None:
    proxy = "http://127.0.0.1:9"
    code = "import os, urllib.request, tests.netguard; print(urllib.request.getproxies())"
    run = subprocess.run(
        [sys.executable, "-c", code],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "HTTPS_PROXY": proxy, "all_proxy": proxy},
        capture_output=True,
        text=True,
        check=True,
    )
    assert proxy not in run.stdout, run.stdout


def test_loopback_is_allowed(network_guard: list[str]) -> None:
    with socket.create_server(("127.0.0.1", 0)) as server:
        port = server.getsockname()[1]
        with socket.create_connection(("localhost", port), timeout=1):
            pass
    assert network_guard == []


@pytest.mark.parametrize(
    ("host", "loopback"),
    [("localhost", True), ("127.0.0.1", True), ("::1", True), (b"127.0.0.2", True),
     ("10.0.0.1", False), ("example.test", False), ("localhost.example.test", False)],
)  # fmt: skip
def test_what_counts_as_loopback(host: str | bytes, loopback: bool) -> None:
    assert is_loopback(host) is loopback
