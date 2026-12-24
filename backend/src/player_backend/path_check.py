"""A path with a control character is a 404 for every route (route_path_policy.py): checked here
once, before the routes and the body cap, so no route sees one. A WebSocket is closed before it
is accepted, as for a path no route has."""

from __future__ import annotations

from fastapi import FastAPI
from starlette.types import ASGIApp, Receive, Scope, Send
from starlette.websockets import WebSocketClose

from player_backend.http_errors import error_response
from player_backend.route_path_policy import has_control_character


class PathCheck:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket") and has_control_character(scope["path"]):
            refusal = (
                error_response(404, "not_found") if scope["type"] == "http" else WebSocketClose()
            )
            await refusal(scope, receive, send)
            return
        await self.app(scope, receive, send)


def install_path_check(app: FastAPI) -> None:
    """Called before the access log's middleware is added, so that it logs and heads the 404."""
    app.add_middleware(PathCheck)
