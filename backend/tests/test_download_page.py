"""The site's /download page and /releases.json (#794): served from the built site folder with the
site's page headers, no account involved, nothing else reachable (no database, no network)."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI

from player_backend.app import create_app
from player_backend.request_policy import CONTENT_SECURITY_POLICY
from player_backend.settings import Settings
from tests.pagehelp import send

SETTINGS = Settings(
    database_url="postgresql://player_app:placeholder@127.0.0.1:1/none",
    site_origin="https://player.test",
)
PAGE = b"<!doctype html><title>Class player</title>"
RELEASES = b'{\n  "release": null\n}\n'
SCRIPT = b"void 0;"
STYLE = b"body{}"
SECRET = b"never served"
FONTS = tuple(
    f"/fonts/{n}.woff2"
    for n in (
        "atkinson-hyperlegible-latin-400-normal",
        "atkinson-hyperlegible-latin-700-normal",
        "big-shoulders-display-latin-600-normal",
        "big-shoulders-display-latin-800-normal",
    )
)
ALL = ("/download", "/releases.json", "/site.js", "/site.css", *FONTS)


def _app(tmp_path: Path, built: bool = True) -> FastAPI:
    site = tmp_path / "site"
    site.mkdir()
    if built:
        (site / "index.html").write_bytes(PAGE)
        (site / "releases.json").write_bytes(RELEASES)
        (site / "site.js").write_bytes(SCRIPT)
        (site / "site.css").write_bytes(STYLE)
        (site / "fonts").mkdir()
        for path in FONTS:
            (site / path.removeprefix("/")).write_bytes(b"wOF2" + path.encode())
    (site / "secret.txt").write_bytes(SECRET)
    return create_app(
        SETTINGS, control_dir=tmp_path / "none", rider_dir=tmp_path / "none", site_dir=site
    )


def _headers_hold(headers: dict[str, str], cache: str) -> None:
    assert headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert headers["referrer-policy"] == "no-referrer"
    assert headers["cache-control"] == cache


def test_download_page(tmp_path: Path) -> None:
    response = send(_app(tmp_path), "GET", "/download")
    assert response.status_code == 200
    assert response.content == PAGE
    assert response.headers["content-type"] == "text/html; charset=utf-8"
    _headers_hold(dict(response.headers), "no-store")


def test_releases_json(tmp_path: Path) -> None:
    response = send(_app(tmp_path), "GET", "/releases.json")
    assert response.status_code == 200
    assert response.content == RELEASES
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"release": None}
    _headers_hold(dict(response.headers), "no-cache")


def test_site_script_and_style(tmp_path: Path) -> None:
    app = _app(tmp_path)
    script = send(app, "GET", "/site.js")
    assert (script.status_code, script.content) == (200, SCRIPT)
    assert script.headers["content-type"] == "text/javascript; charset=utf-8"
    style = send(app, "GET", "/site.css")
    assert (style.status_code, style.content) == (200, STYLE)
    assert style.headers["content-type"] == "text/css; charset=utf-8"
    _headers_hold(dict(script.headers), "no-cache")
    _headers_hold(dict(style.headers), "no-cache")


def test_fonts(tmp_path: Path) -> None:
    app = _app(tmp_path)
    for path in FONTS:
        response = send(app, "GET", path)
        assert response.status_code == 200
        assert response.content == b"wOF2" + path.encode()
        assert response.headers["content-type"] == "font/woff2"
        _headers_hold(dict(response.headers), "no-cache")


def test_a_link_is_never_served(tmp_path: Path) -> None:
    outside = tmp_path / "outside.txt"
    outside.write_bytes(SECRET)
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_bytes(PAGE)
    (site / "releases.json").symlink_to(outside)
    app = create_app(
        SETTINGS, control_dir=tmp_path / "none", rider_dir=tmp_path / "none", site_dir=site
    )
    for path in ("/releases.json", "/download"):
        assert SECRET not in send(app, "GET", path).content
    assert send(app, "GET", "/releases.json").status_code == 404
    assert send(app, "GET", "/download").status_code == 200
    # A linked folder is not followed either.
    linked = tmp_path / "linked"
    linked.symlink_to(site, target_is_directory=True)
    app = create_app(
        SETTINGS, control_dir=tmp_path / "none", rider_dir=tmp_path / "none", site_dir=linked
    )
    assert send(app, "GET", "/download").status_code == 404


def test_no_account_needed(tmp_path: Path) -> None:
    app = _app(tmp_path)
    for path in ALL:
        response = send(app, "GET", path)
        assert response.status_code == 200
        assert "set-cookie" not in response.headers


def test_unknown_paths_are_404(tmp_path: Path) -> None:
    app = _app(tmp_path)
    for path in (
        "/download/x",
        "/downloads",
        "/secret.txt",
        "/releases.json/x",
        "/site.js/x",
        "/index.html",
        "/site.js.map",
        "/play",
    ):
        response = send(app, "GET", path)
        assert response.status_code == 404, path
        assert SECRET not in response.content
        assert response.headers["content-security-policy"] == CONTENT_SECURITY_POLICY


def test_only_get(tmp_path: Path) -> None:
    app = _app(tmp_path)
    for path in ALL:
        assert send(app, "POST", path).status_code == 405


def test_not_built_is_404(tmp_path: Path) -> None:
    app = _app(tmp_path, built=False)
    for path in ALL:
        assert send(app, "GET", path).status_code == 404
