"""Pure rules for which log lines are written as they are (ADR 0002, section 11).

No line holds a query string or a value of a setting. The backend's own lines are written so that
they hold neither. The server's (uvicorn, and websockets under it) and the database pool's
(pool_line_policy.py) are known one by one, with values known to be harmless: a line in the list
is written, a handshake's with its path alone. Every other line, of these or of any other library,
could quote a request or a setting: it is still written, but as where it came from. Its level and
its error (error_outline.py) stay with it, so nothing is silenced.
"""

from __future__ import annotations

import logging
import os
from pathlib import PurePath
from typing import Final

from player_backend.log_path_policy import path_only
from player_backend.pool_line_policy import POOL_LOGGER, pool_line

# The backend's own loggers: this one, with everything under it.
OWN_LOGGER: Final = "player_backend"
NOT_SHOWN: Final = "line not shown"
SERVER_LOGGER: Final = "uvicorn.error"

# A handshake's line: the client, the path with its query, and for one of them the status.
HANDSHAKE_LINES: Final = frozenset(
    {
        '%s - "WebSocket %s" [accepted]',
        '%s - "WebSocket %s" 403',
        '%s - "WebSocket %s" %d',
    }
)
SERVER_LINES: Final = frozenset(
    {
        # The start and the end.
        "Started server process [%d]",
        "Waiting for application startup.",
        "Application startup complete.",
        "Application startup failed. Exiting.",
        "Uvicorn running on %s://%s:%d (Press CTRL+C to quit)",
        "Uvicorn running on %s://[%s]:%d (Press CTRL+C to quit)",
        "Shutting down",
        "Waiting for connections to close. (CTRL+C to force quit)",
        "Waiting for background tasks to complete. (CTRL+C to force quit)",
        "Cancel %s running task(s), timeout graceful shutdown exceeded",
        "Waiting for application shutdown.",
        "Application shutdown complete.",
        "Application shutdown failed. Exiting.",
        "Finished server process [%d]",
        # A request or a connection, in fixed words.
        "Invalid HTTP request received.",
        "Unsupported upgrade request.",
        "Exceeded concurrency limit.",
        "connection open",
        "connection rejected (%d %s)",
        "connection closed",
        # An error: what raised it is in the record.
        "Exception in ASGI application\n",
        "ASGI callable returned without starting response.",
        "ASGI callable returned without completing response.",
        "ASGI callable returned without sending handshake.",
        "opening handshake failed",
        "connection handler failed",
        "closing handshake failed",
        "data transfer failed",
        "keepalive ping failed",
    }
)


def is_own(name: str) -> bool:
    return name == OWN_LOGGER or name.startswith(OWN_LOGGER + ".")


def line_of(record: logging.LogRecord) -> str:
    """What is written as the message of `record`. Never raises."""
    try:
        return _known(record) or _place(record)
    except Exception:  # a line whose values do not fit its text
        return _place(record)


def _known(record: logging.LogRecord) -> str | None:
    if is_own(record.name):
        return record.getMessage()
    if record.name == POOL_LOGGER:
        return pool_line(record.msg, record.args if isinstance(record.args, tuple) else ())
    if record.name != SERVER_LOGGER:
        return None
    if not record.args and (reason := _start_or_end_error(record)) is not None:
        return reason
    if record.msg in SERVER_LINES:
        return record.getMessage().rstrip("\n")
    if record.msg in HANDSHAKE_LINES and isinstance(record.args, tuple):
        client, address, *status = record.args
        return record.msg % (client, path_only(str(address)), *status)
    return None


def _start_or_end_error(record: logging.LogRecord) -> str | None:
    """Why the server could not start or end: the port it could not open, or an error of the app's
    own start or end, whose text the server hands on whole."""
    source = PurePath(record.pathname).parts[-3:]
    if isinstance(record.msg, OSError):
        if source[-2:] != ("uvicorn", "server.py"):
            return None
        return f"port not opened: {os.strerror(record.msg.errno or 0)}"
    if source == ("uvicorn", "lifespan", "on.py") and record.msg not in SERVER_LINES:
        return "the app's own start or end failed"
    return None


def _place(record: logging.LogRecord) -> str:
    return f"{NOT_SHOWN}, from {record.filename}:{record.lineno} in {record.funcName}"
