"""The application factory. Creating the app opens no connection and reads no secret by itself:
the executor's pool is opened when the server starts the app and closed when it stops it."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response

from player_backend.bearer_blocks import BearerBlocks
from player_backend.body_cap import install_body_cap
from player_backend.classbeat_api import router as classbeat_router
from player_backend.classbeat_client import ClassbeatClient, client_from
from player_backend.classbeat_settings import ClassbeatSettings
from player_backend.control_page import (
    CONTROL_DIR,
    RIDER_DIR,
    control_router,
    load_files,
    rider_router,
)
from player_backend.db.executor import address_can_be_read, open_pool
from player_backend.health import router as health_router
from player_backend.http_errors import error_response, install_error_handlers
from player_backend.live import router as live_router
from player_backend.live.hub import Hub
from player_backend.live.recheck import RecheckLoop, RecheckTiming
from player_backend.live.registry import Registry
from player_backend.live.service import LiveService
from player_backend.log_path_policy import method_word, path_only
from player_backend.logging_setup import configure_logging
from player_backend.mail import Mailer
from player_backend.no_mailer import NoMailer
from player_backend.path_check import install_path_check
from player_backend.player_api import router as player_router
from player_backend.process_reports import take_process_reports
from player_backend.response_header_policy import headers_for, unstated_cache
from player_backend.settings import Settings, SettingsError
from player_backend.site import router as site_router
from player_backend.site.state import SiteState
from player_backend.site_pages import SITE_DIR, install_site
from player_backend.smtp_mailer import mailer_from_env
from player_backend.source_api import router as source_router

# How long shutdown waits for the live sessions' audit writes still running off the event loop.
LIVE_DRAIN_WITHIN = 5.0

_access_log = logging.getLogger("player_backend.access")
_log = logging.getLogger("player_backend.app")


def create_app(
    settings: Settings,
    mailer: Mailer | None = None,
    live_recheck: RecheckTiming | None = RecheckTiming(),  # noqa: B008 (frozen)
    control_dir: Path = CONTROL_DIR,
    rider_dir: Path = RIDER_DIR,
    site_dir: Path = SITE_DIR,
    classbeat: ClassbeatClient | None = None,
) -> FastAPI:
    """`live_recheck` None runs no re-check loop: for tests that drive the re-check by hand.

    `control_dir` is the built companion page and `rider_dir` the built rider page
    (control_page.py), and `site_dir` the built site (site_pages.py), each read once, here.
    `classbeat` None: no sign-in with classbeat.
    """
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        pool = open_pool(settings.database_url)
        app.state.site = SiteState(
            settings=settings, pool=pool, mailer=mailer or NoMailer(), classbeat=classbeat
        )
        if classbeat is not None and not await asyncio.to_thread(classbeat.keys.refresh):
            # ADR 0010, section 3: fetched at start; a token is refused until a fetch succeeds.
            _log.warning("classbeat key set not fetched")
        # ADR 0002, section 8: the live sessions, in this process's memory only.
        app.state.live = service = LiveService(Registry(), pool)
        # Its WebSocket connections (live/ws.py), told by the registry of ends and drops.
        app.state.live_hub = Hub(service)
        loop = None
        if live_recheck is not None:
            loop = RecheckLoop(service, settings.database_url, live_recheck)
            loop.start()
        try:
            yield
        finally:
            try:
                if loop is not None:
                    loop.stop()
                # Before the pool closes: an end handed off the loop (a `hello`) is still written.
                if not await service.drain(LIVE_DRAIN_WITHIN):
                    _log.warning("live writes left at shutdown")
            finally:
                pool.close()

    app = FastAPI(
        title="Class player backend",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        # A path with a `/` too many is a 404, not a redirect: its address would take the request's
        # own scheme, `http` behind the TLS proxy, and carry the query (a pairing code).
        redirect_slashes=False,
        lifespan=lifespan,
    )
    app.state.settings = settings
    # Section 10: bearer tokens this process refuses without a lookup. In memory only.
    app.state.bearer_blocks = BearerBlocks()
    install_error_handlers(app)
    app.include_router(health_router)
    app.include_router(site_router)
    install_site(app, site_dir)
    app.include_router(player_router)
    app.include_router(source_router)
    app.include_router(live_router)
    app.include_router(classbeat_router)
    app.include_router(control_router(load_files(control_dir)))
    app.include_router(rider_router(load_files(rider_dir, "rider")))
    # Before the access log: a middleware added later runs outside it.
    install_body_cap(app)
    install_path_check(app)

    @app.middleware("http")
    async def access_log(  # pyright: ignore[reportUnusedFunction]
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        started = time.monotonic()
        try:
            response = await call_next(request)
        except Exception:
            # Answered here so that this response has the headers too. The log line holds the
            # exception's type only (logging_setup.py).
            _log.exception("unhandled error")
            response = error_response(500, "internal_error")
        # ADR 0002, section 5: the page headers on every response, no-store on the APIs.
        # nosniff on every response, from here alone (#1331): it replaces what a route set.
        # ADR 0005, section 8: the companion page's own, under /control.
        # ADR 0007, section 5: the rider page's, under /j.
        # Chosen by the routed path, and no-store by the full path too (response_header_policy).
        root_path = request.scope.get("root_path", "")
        response.headers.update(headers_for(request.scope["path"], root_path, settings.site_origin))
        if "cache-control" not in response.headers:
            response.headers.update(unstated_cache(response.headers.get("content-type")))
        # Method, path and status only: never the query string, a header or a body.
        _access_log.info(
            "request",
            extra={
                "fields": {
                    "method": method_word(request.method),
                    "path": path_only(request.url.path),
                    "status": response.status_code,
                    "duration_ms": round((time.monotonic() - started) * 1000, 1),
                }
            },
        )
        return response

    return app


def app_from_env() -> FastAPI:
    """Entry point for the server: `uvicorn --factory player_backend.app:app_from_env`.

    The SMTP mailer when `PLAYER_SMTP_HOST` is set (smtp_settings.py), else `NoMailer`. Sign-in
    with classbeat when `PLAYER_CLASSBEAT_ISSUER` is set (classbeat_settings.py).
    """
    configure_logging("INFO")  # until the settings say otherwise
    take_process_reports()
    try:
        return _made_from_env()
    except SettingsError:
        raise  # its words are fixed: they name the setting and never its value
    except Exception:
        # Not left to Python or the server: they would write the error's message.
        _log.exception("the app could not be made")
        raise SystemExit(1) from None


def _made_from_env() -> FastAPI:
    settings = Settings.from_env()
    if not address_can_be_read(settings.database_url):
        raise SettingsError(
            "PLAYER_DATABASE_URL cannot be read as a database address (the image makes it from "
            "PLAYER_DB_HOST, PLAYER_DB_NAME and the password file)"
        )
    classbeat = ClassbeatSettings.from_env(settings.site_origin)
    return create_app(
        settings,
        mailer_from_env(),
        classbeat=None if classbeat is None else client_from(classbeat),
    )
