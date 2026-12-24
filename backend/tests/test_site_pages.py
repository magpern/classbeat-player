"""The website and the web player page as the backend serves them (#1298): the addresses of
site.md's table and `/play`, their headers, the files they load, and nothing else (no database,
no network). The release data and the site's files one by one are in test_download_page.py."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI

from player_backend.app import create_app
from player_backend.settings import Settings
from player_backend.site_page_policy import ADDRESSES, CLASS_ADDRESS
from player_backend.site_pages import SITE_DIR
from tests.pagehelp import send
from tests.sitewalk import CLASS_ID, HEADERS, OTHER_PAGES, asgi_fetch, faults, spec_addresses

SETTINGS = Settings(
    database_url="postgresql://player_app:placeholder@127.0.0.1:1/none",
    site_origin="https://player.test",
)
SPEC = Path(__file__).resolve().parents[2] / "docs" / "design" / "site.md"
PAGES = (*spec_addresses(SPEC.read_text("utf-8")), *OTHER_PAGES)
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


def test_the_served_addresses_are_the_specs() -> None:
    served = {a.replace("{class_id}", CLASS_ID) for a in (*ADDRESSES, CLASS_ADDRESS)}
    assert served | {"/play"} == set(PAGES)
    assert len(PAGES) == 14


@pytest.mark.parametrize("address", PAGES)
def test_every_address_is_its_page_with_the_sites_headers(app: FastAPI, address: str) -> None:
    page = BUILD["play/index.html" if address == "/play" else "index.html"]
    for method in ("GET", "HEAD"):
        answer = send(app, method, address)
        assert answer.status_code == 200
        assert answer.content == page
        assert answer.headers["content-type"] == "text/html; charset=utf-8"
        for name, value in HEADERS.items():
            assert answer.headers.get_list(name) == [value]
        assert "set-cookie" not in answer.headers
    for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
        assert send(app, method, address).status_code == 405, method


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
