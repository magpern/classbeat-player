"""`X-Content-Type-Options: nosniff` on every kind of answer, once (#1331; no database): the pages
and their files, the APIs, and the errors, those of the framework and of the middlewares included.
Every route is asked in test_site_requests.py; the files' content types are held by sitewalk.py."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI, Response

from player_backend.app import create_app
from player_backend.settings import Settings
from tests.pagehelp import send
from tests.sitewalk import asgi_fetch, phone_faults

SETTINGS = Settings(
    database_url="postgresql://player_app:placeholder@127.0.0.1:1/none",
    site_origin="https://player.test",
)
NAMES = ("index.html", "a.js", "a.css", "fonts/a.woff2")


def _build(folder: Path) -> Path:
    for name in NAMES:
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")
    return folder


@pytest.fixture
def app(tmp_path: Path) -> FastAPI:
    site = _build(tmp_path / "site")
    (site / "site.js").write_bytes(b"x")
    (site / "releases.json").write_bytes(b"{}")
    _build(site / "play")
    return create_app(
        SETTINGS,
        live_recheck=None,
        control_dir=_build(tmp_path / "control"),
        rider_dir=_build(tmp_path / "j"),
        site_dir=site,
    )


@pytest.mark.parametrize("root_path", ["", "/player"])
@pytest.mark.parametrize(
    ("method", "path", "status"),
    [
        ("GET", "/", 200),
        ("GET", "/site.js", 200),
        ("GET", "/releases.json", 200),
        ("GET", "/fonts/a.woff2", 200),
        ("GET", "/play", 200),
        ("GET", "/play/a.js", 200),
        ("GET", "/control", 200),
        ("GET", "/control/a.css", 200),
        ("GET", "/j", 200),
        ("GET", "/j/fonts/a.woff2", 200),
        ("GET", "/healthz", 200),
        ("GET", "/nothing", 404),
        ("GET", "/api/site/nothing", 404),
        ("GET", "/control/nothing", 404),
        ("GET", "/%00", 404),  # path_check.py
        ("POST", "/healthz", 405),
        ("HEAD", "/j", 405),
        ("GET", "/broken", 500),
    ],
)
def test_every_kind_of_answer_says_nosniff_once(
    app: FastAPI, root_path: str, method: str, path: str, status: int
) -> None:
    def broken() -> Response:
        raise RuntimeError("boom")

    app.add_api_route("/broken", broken, methods=["GET"])
    answer = send(app, method, path, root_path)
    assert answer.status_code == status
    assert answer.headers.get_list("x-content-type-options") == ["nosniff"]


def test_the_not_found_page_says_nosniff(app: FastAPI) -> None:
    answer = send(app, "GET", "/nothing", accept="text/html")
    assert (answer.status_code, answer.content) == (404, b"x")
    assert answer.headers.get_list("x-content-type-options") == ["nosniff"]


def test_a_route_that_sets_it_itself_is_still_answered_with_one(app: FastAPI) -> None:
    def own() -> Response:
        answer = Response("x")
        answer.headers.append("x-content-type-options", "nosniff")
        answer.headers.append("X-Content-Type-Options", "other")
        return answer

    app.add_api_route("/own", own, methods=["GET"])
    answer = send(app, "GET", "/own")
    assert answer.headers.get_list("x-content-type-options") == ["nosniff"]


@pytest.mark.parametrize("base", ["/control", "/j"])
def test_the_walk_faults_a_phone_file_without_its_type(app: FastAPI, base: str) -> None:
    """Must fail: a new kind of file the backend has no type for, a wrong type, no `nosniff`."""
    fetch = asgi_fetch(app)
    assert phone_faults(fetch, base, NAMES) == []
    assert phone_faults(fetch, base, ["logo.svg"]) == [f"{base}/logo.svg: 404"]
    # Served, but of a kind the walk has no type for: noticed as well.
    svg = {"content-type": "image/svg+xml"}
    named = phone_faults(lambda _: (200, svg, b"x"), base, ["logo.svg"])
    assert named == [
        f"{base}/logo.svg: content-type is 'image/svg+xml'",
        f"{base}/logo.svg: x-content-type-options is None",
    ]
    plain = {"content-type": "text/plain", "x-content-type-options": "nosniff"}
    assert phone_faults(lambda _: (200, plain, b"x"), base, ["a.js"]) == [
        f"{base}/a.js: content-type is 'text/plain'"
    ]
