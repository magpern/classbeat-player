"""A path with a control character is a 404 for every route, before the routes (no database: a
request that reached a route would need one)."""

from __future__ import annotations

import asyncio
import re
from pathlib import Path
from urllib.parse import quote

import pytest
from starlette.types import Message, Scope

from player_backend.app import create_app
from player_backend.route_path_policy import has_control_character
from player_backend.settings import Settings
from tests.pagehelp import send
from tests.routehelp import WEBSOCKETS, routes_of

SETTINGS = Settings(
    database_url="postgresql://player_app:placeholder@127.0.0.1:1/none",
    site_origin="https://player.test",
)
CONTROLS = ("\n", "\r", "\t", "\0", "\x1f", "\x7f", "\x85")


def test_which_paths_have_one() -> None:
    assert all(has_control_character("/pair" + c) for c in CONTROLS)
    assert not any(
        has_control_character(p) for p in ("/pair", "/classes/a b", "/classes/\u00e5", "")
    )


@pytest.mark.parametrize("root_path", ["", "/player"])
def test_every_route_answers_404(tmp_path: Path, root_path: str) -> None:
    (tmp_path / "index.html").write_bytes(b"<p>page</p>")
    app = create_app(
        SETTINGS, live_recheck=None, control_dir=tmp_path, rider_dir=tmp_path, site_dir=tmp_path
    )
    routes = [(r.method, re.sub(r"\{[^}]*\}", "x", r.path)) for r in routes_of(app)]
    assert len(routes) > 40
    for method, path in routes:
        for control in CONTROLS:
            for spoiled in (path + control, path[:1] + control + path[1:]):
                answer = send(app, method, quote(spoiled), root_path, "text/html")
                assert answer.status_code == 404, (method, spoiled)
                assert answer.json() == {"error": "not_found"}
                assert answer.headers["referrer-policy"] == "no-referrer"
                assert "content-security-policy" in answer.headers


def test_a_websocket_is_closed_before_it_is_accepted() -> None:
    app = create_app(SETTINGS, live_recheck=None)
    sent: list[Message] = []

    async def receive() -> Message:
        return {"type": "websocket.connect"}

    async def deliver(message: Message) -> None:
        sent.append(message)

    for path in WEBSOCKETS:
        for control in CONTROLS:
            scope: Scope = {
                "type": "websocket",
                "path": path + control,
                "root_path": "",
                "query_string": b"",
                "headers": [],
                "client": ("198.51.100.9", 40000),
                "server": ("player.test", 443),
            }
            sent.clear()
            asyncio.run(app(scope, receive, deliver))
            assert [m["type"] for m in sent] == ["websocket.close"]
