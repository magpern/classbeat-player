"""Serves the website, `web/dist/site/`, at the addresses of its table, and the web player page,
`web/dist/site/play/`, at `/play` (site_page_policy.py says which paths these are).

The files are read and answered as the phone pages' are (control_page.py): once, when the app is
made, into a table; no path from a request reaches the disk. Nothing here reads a cookie or a
token: the pages are the same for everyone, and what a person may see comes from the API. The
page headers are set for every answer by the app's middleware (app.py).
"""

from __future__ import annotations

from pathlib import Path
from typing import Final, cast

from fastapi import APIRouter, FastAPI, HTTPException, Request, Response
from fastapi.exception_handlers import http_exception_handler

from player_backend.control_page import (
    WEB_DIST,
    PageFiles,
    Served,
    answer,
    load_files,
    page_router,
)
from player_backend.route_path_policy import routed_path
from player_backend.site_page_policy import (
    ADDRESSES,
    CACHE,
    CLASS_ADDRESS,
    DATA_TYPES,
    FILES,
    FONT_FOLDER,
    PAGE_CACHE,
    PLAY_FOLDER,
    PLAY_PATH,
    is_class_id,
    wants_not_found_page,
)

SITE_DIR: Final = WEB_DIST / "site"


def _add(router: APIRouter, address: str, served: Served | None) -> None:
    def file() -> Response:
        return answer(served)

    router.add_api_route(address, file, methods=["GET"])


def _play_files(folder: Path) -> PageFiles:
    if folder.is_symlink():
        return PageFiles(page=None, assets={})
    return load_files(folder / PLAY_FOLDER, "play", cache=CACHE, page_cache=PAGE_CACHE)


def install_site(app: FastAPI, folder: Path) -> None:
    files = load_files(folder, "site", also=DATA_TYPES, cache=CACHE, page_cache=PAGE_CACHE)
    app.include_router(_site_router(folder, files))

    async def not_found(request: Request, error: Exception) -> Response:
        path = routed_path(request.scope["path"], request.scope.get("root_path", ""))
        accept = request.headers.get("accept", "")
        if files.page is None or request.method != "GET" or not wants_not_found_page(path, accept):
            return await http_exception_handler(request, cast(HTTPException, error))
        page = answer(files.page)
        page.status_code = 404
        return page

    app.add_exception_handler(404, not_found)


def _site_router(folder: Path, files: PageFiles) -> APIRouter:
    """GET only: any other method is a 405. What is not built answers 404. The routes are the
    same whatever the build holds, so the guard tests see every one."""
    router = APIRouter()
    for address in ADDRESSES:
        _add(router, address, files.page)

    @router.api_route(CLASS_ADDRESS, methods=["GET"])
    def class_page(class_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        if not is_class_id(class_id):
            raise HTTPException(404)
        return answer(files.page)

    for name in FILES:
        _add(router, "/" + name, files.assets.get(name))

    @router.api_route(f"/{FONT_FOLDER}/{{name}}", methods=["GET"])
    def font(name: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        return answer(files.assets.get(f"{FONT_FOLDER}/{name}"))

    router.include_router(page_router(PLAY_PATH, _play_files(folder)))
    return router
