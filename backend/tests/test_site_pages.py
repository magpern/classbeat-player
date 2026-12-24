"""The website and the web player page as the backend serves them (#1298): the addresses of
the site and `/play`, their headers, the files they load, and nothing else (no database,
no network). The release data and the site's files one by one are in test_download_page.py."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.responses import HTMLResponse, Response

from player_backend.app import create_app
from player_backend.control_page import answer as file_answer
from player_backend.control_page import load_files
from player_backend.settings import Settings
from player_backend.site_page_policy import ADDRESSES, CLASS_ADDRESS
from player_backend.site_pages import SITE_DIR
from tests.pagehelp import send
from tests.sitewalk import (
    CLASS_ID,
    HEADERS,
    PAGE_HEADERS,
    PLAY,
    Answer,
    asgi_fetch,
    faults,
    table_faults,
)

SETTINGS = Settings(
    database_url="postgresql://player_app:placeholder@127.0.0.1:1/none",
    site_origin="https://player.test",
)
PAGES = (*ADDRESSES, CLASS_ADDRESS.replace("{class_id}", CLASS_ID), PLAY)
SECRET = b"never served"
BUILD = {
    "index.html": b'<link href="/site.css"><script src="/site.js"></script>',
    "site.js": b'fetch("/releases.json"); fetch("/api/site/me");',
    "site.css": b'@font-face{src:url("/fonts/a-latin.woff2")}',
    "releases.json": b"{}",
    "fonts/a-latin.woff2": b"wOF2\x80a",
    "play/index.html": b'<link href="/play/room.css"><script src="/play/play.js"></script>',
    "play/play.js": b"void 0;",
    "play/room.css": b"@font-face{src:url(/play/fonts/b-latin.woff2)}",
    "play/fonts/b-latin.woff2": b"wOF2\x80b",
}


def _build(folder: Path, files: dict[str, bytes] = BUILD) -> Path:
    for name, body in {**files, "secret.txt": SECRET, "play/secret.txt": SECRET}.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    return folder


def _app(site: Path) -> FastAPI:
    none = site.parent / "none"
    return create_app(SETTINGS, live_recheck=None, control_dir=none, rider_dir=none, site_dir=site)


@pytest.fixture
def app(tmp_path: Path) -> FastAPI:
    return _app(_build(tmp_path / "site"))


def test_a_page_only_the_site_or_only_the_backend_has_is_a_fault() -> None:
    """The image check compares the site's own table with the backend's by this function."""
    assert table_faults(("/", "/classes/{id}"), ("/", "/classes/{class_id}")) == []
    assert table_faults(("/", "/help"), ("/", "/old")) == [
        "/help: a page of the site the backend does not serve",
        "/old: served, but no page of the site",
    ]


@pytest.mark.parametrize("address", PAGES)
def test_every_address_is_its_page_with_the_sites_headers(app: FastAPI, address: str) -> None:
    page = BUILD["play/index.html" if address == "/play" else "index.html"]
    answer = send(app, "GET", address)
    assert answer.status_code == 200
    assert answer.content == page
    assert answer.headers["content-type"] == "text/html; charset=utf-8"
    for name, value in PAGE_HEADERS.items():
        assert answer.headers.get_list(name) == [value]
    assert "set-cookie" not in answer.headers
    for method in ("HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
        assert send(app, method, address).status_code == 405, method


@pytest.mark.parametrize("name", [n for n in BUILD if not n.endswith("index.html")])
def test_a_file_a_page_loads_keeps_its_caching(app: FastAPI, name: str) -> None:
    answer = send(app, "GET", f"/{name}")
    assert answer.status_code == 200
    assert answer.headers.get_list("cache-control") == ["no-cache"]


def test_a_page_routed_by_hand_is_not_kept_unless_it_asks(tmp_path: Path) -> None:
    app = _app(_build(tmp_path / "site"))
    built = load_files(tmp_path / "site", "help")
    kept = load_files(tmp_path / "site", "help", page_cache="no-cache")

    def add(address: str, made: Response) -> None:
        def page() -> Response:
            return made

        app.add_api_route(address, page, methods=["GET"])

    add("/help", file_answer(built.page))
    add("/written", HTMLResponse("<p>Help</p>"))
    add("/asked", file_answer(kept.page))
    for address, cache in (("/help", "no-store"), ("/written", "no-store"), ("/asked", "no-cache")):
        answer = send(app, "GET", address)
        assert answer.status_code == 200, address
        assert answer.headers.get_list("cache-control") == [cache], address
    # An answer that is no page is left as it was.
    assert "cache-control" not in send(app, "GET", "/healthz").headers


def test_the_walk_faults_a_page_that_may_be_kept_and_a_file_that_may_not(app: FastAPI) -> None:
    fetch = asgi_fetch(app)

    def swapped(address: str) -> Answer:
        status, headers, body = fetch(address)
        other = {"no-store": "no-cache", "no-cache": "no-store"}.get(
            headers.get("cache-control", ""), ""
        )
        return status, {**headers, "cache-control": other}, body

    found = faults(swapped, ("/play",), ())
    assert "/play: cache-control is 'no-cache'" in found
    assert "/play/play.js: cache-control is 'no-store'" in found


def test_every_file_a_page_loads_is_served(app: FastAPI) -> None:
    assert faults(asgi_fetch(app), PAGES, BUILD) == []


@pytest.mark.parametrize("missing", [n for n in BUILD if not n.endswith("index.html")])
def test_a_file_missing_from_the_image_is_a_fault(tmp_path: Path, missing: str) -> None:
    """Must fail: the walk names the file, from what the pages load and from the build alike."""
    left = {name: body for name, body in BUILD.items() if name != missing}
    fetch = asgi_fetch(_app(_build(tmp_path / "site", left)))
    assert faults(fetch, PAGES, ()) == [f"/{missing}: 404"]
    assert faults(fetch, (), [missing]) == [f"/{missing}: 404"]


def test_a_missing_page_wrong_headers_and_another_origin_are_faults(tmp_path: Path) -> None:
    left = {name: body for name, body in BUILD.items() if name != "play/index.html"}
    left["index.html"] += b'<script src="https://cdn.example/x.js"></script>'
    fetch = asgi_fetch(_app(_build(tmp_path / "site", left)))
    found = faults(fetch, ("/pair", "/play"), ())
    assert found == ["/pair: loads https://cdn.example/x.js from another origin", "/play: 404"]
    assert "/healthz: content-type is 'application/json'" in faults(fetch, ("/healthz",), ())
    assert "/healthz: cache-control is None" in faults(fetch, ("/healthz",), ())


@pytest.mark.parametrize(
    "path",
    [
        "/index.html",
        "/play/index.html",
        "/secret.txt",
        "/play/secret.txt",
        "/site.js.map",
        "/play/nothing.js",
        "/play/fonts/nothing.woff2",
        "/fonts/b-latin.woff2",
        "/fonts/site.js",
        "/fonts/site.css",
        "/fonts/releases.json",
        "/fonts/index.html",
        "/fonts/play.js",
        "/playx",
        "/sign-in/x",
        "/classes/",
        "/classes/x",
        f"/classes/{CLASS_ID.upper()}",
        f"/classes/{CLASS_ID}%0a",
        f"/classes/{CLASS_ID}/x",
        "/classes/..%2fsecret.txt",
        "/play/../secret.txt",
        "/play/..%2fsecret.txt",
        "/..%2fsecret.txt",
        "/pair/",
        "//pair",
        "/Pair",
        "/account/nothing",
        "/link",
        "/nothing",
        "/api",
        "/api/",
        "/api/site",
        "/api/site/nothing",
        "/api/site/classes/",
        "/api/live/nothing",
    ],
)
def test_anything_else_is_a_404(app: FastAPI, path: str) -> None:
    answer = send(app, "GET", path)
    assert answer.status_code == 404
    assert answer.headers["content-type"] == "application/json"
    assert answer.headers["content-security-policy"] == HEADERS["content-security-policy"]
    assert SECRET not in answer.content


# What a browser sends when a person opens an address.
OPENS = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8"


@pytest.mark.parametrize(
    "path",
    ["/nothing", "/clases", "/classes/", "/classes/x", "/account/nothing", "/pair/", "//pair"],
)
def test_an_address_typed_wrong_gets_the_sites_page_with_a_404(app: FastAPI, path: str) -> None:
    answer = send(app, "GET", path, accept=OPENS)
    assert (answer.status_code, answer.content) == (404, BUILD["index.html"])
    assert answer.headers["content-type"] == "text/html; charset=utf-8"
    for name, value in PAGE_HEADERS.items():
        assert answer.headers.get_list(name) == [value]
    for accept in (None, "*/*", "application/json", "text/htmlx"):
        json = send(app, "GET", path, accept=accept)
        assert json.status_code == 404
        assert json.headers["content-type"] == "application/json"
    assert send(app, "POST", path, accept=OPENS).headers["content-type"] == "application/json"


def test_under_a_prefix_the_not_found_page_follows_the_routed_path(app: FastAPI) -> None:
    page = send(app, "GET", "/nothing", "/player", OPENS)
    assert (page.status_code, page.content) == (404, BUILD["index.html"])
    api = send(app, "GET", "/api/site/nothing", "/player", OPENS)
    assert (api.status_code, api.headers["content-type"]) == (404, "application/json")


@pytest.mark.parametrize(
    "path",
    [
        "/api",
        "/api/",
        "/api/site/nothing",
        "/api/live/nothing",
        "/nothing.js",
        "/index.html",
        "/fonts/nothing.woff2",
        "/play/nothing.js",
        "/control/nothing",
        "/j/nothing",
        "/play/nothing",
    ],
)
def test_api_paths_and_files_keep_the_json_404(app: FastAPI, path: str) -> None:
    answer = send(app, "GET", path, accept=OPENS)
    assert answer.status_code == 404
    assert answer.headers["content-type"] == "application/json"


def test_without_a_built_site_the_404_is_json(tmp_path: Path) -> None:
    answer = send(_app(tmp_path / "none"), "GET", "/nothing", accept=OPENS)
    assert (answer.status_code, answer.headers["content-type"]) == (404, "application/json")


def test_the_files_are_read_once_at_the_start(tmp_path: Path) -> None:
    site = _build(tmp_path / "site")
    app = _app(site)
    (site / "late.js").write_bytes(SECRET)
    (site / "play" / "late.js").write_bytes(SECRET)
    for name in BUILD:
        (site / name).unlink()
    assert send(app, "GET", "/late.js").status_code == 404
    assert send(app, "GET", "/play/late.js").status_code == 404
    assert faults(asgi_fetch(app), PAGES, BUILD) == []


def test_a_linked_folder_is_not_served(tmp_path: Path) -> None:
    real = _build(tmp_path / "real")
    (tmp_path / "all").symlink_to(real, target_is_directory=True)
    app = _app(tmp_path / "all")
    assert [send(app, "GET", a).status_code for a in PAGES] == [404] * len(PAGES)
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_bytes(BUILD["index.html"])
    (site / "play").symlink_to(real / "play", target_is_directory=True)
    app = _app(site)
    assert send(app, "GET", "/pair").status_code == 200
    for path in ("/play", "/play/play.js"):
        assert send(app, "GET", path).status_code == 404


def test_the_real_build_is_served_whole() -> None:
    """When the web lane's site is built here. In CI the image check does this
    (scripts/test-backend-deploy.sh), on the files the image holds."""
    if not (SITE_DIR / "index.html").is_file():
        pytest.skip("web/dist/site is not built (npm run build in web/)")
    built = [p.relative_to(SITE_DIR).as_posix() for p in SITE_DIR.rglob("*") if p.is_file()]
    assert "play/play.js" in built and "releases.json" in built
    assert faults(asgi_fetch(create_app(SETTINGS, live_recheck=None)), PAGES, built) == []
