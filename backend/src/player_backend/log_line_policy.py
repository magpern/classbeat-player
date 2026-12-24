"""Pure rules for which log lines are written as they are (ADR 0002, section 11).

No line holds a query string. The backend's own lines and the database pool's are written so that
they hold none. The server's (uvicorn, and websockets under it) are known one by one: a line in
this list is written, a handshake's with its path alone. Every other line, of these or of any other
library, could quote a request: it is still written, but as where it came from. Its level and its
error (error_outline.py) stay with it, so nothing is silenced.
"""

from __future__ import annotations

import logging
import re
from pathlib import PurePath
from typing import Final

# Loggers whose lines are written as they are, with everything under them.
OWN_LOGGERS: Final = ("player_backend", "psycopg.pool")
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
# Where a path ends: at its query or its fragment, percent-encoded ones included.
_PATH_END = re.compile(r"\?|#|%3F|%23", re.IGNORECASE)


def path_only(address: str) -> str:
    return _PATH_END.split(address, maxsplit=1)[0]


def line_of(record: logging.LogRecord) -> str:
    """What is written as the message of `record`. Never raises."""
    try:
        return _known(record) or _place(record)
    except Exception:  # a line whose values do not fit its text
        return _place(record)


def _known(record: logging.LogRecord) -> str | None:
    if any(record.name == own or record.name.startswith(own + ".") for own in OWN_LOGGERS):
        return record.getMessage()
    if record.name != SERVER_LOGGER:
        return None
    if _is_start_or_end_error(record):
        return str(record.msg)
    if record.msg in SERVER_LINES:
        return record.getMessage().rstrip("\n")
    if record.msg in HANDSHAKE_LINES and isinstance(record.args, tuple):
        client, address, *status = record.args
        return record.msg % (client, path_only(str(address)), *status)
    return None


def _is_start_or_end_error(record: logging.LogRecord) -> bool:
    """The reason the server could not start or end: the port it could not open (an `OSError`),
    or the text of the app's own start or end. Neither is about a request."""
    if record.args:
        return False
    source = PurePath(record.pathname).parts[-3:]
    if isinstance(record.msg, OSError):
        return source[-2:] == ("uvicorn", "server.py")
    return source == ("uvicorn", "lifespan", "on.py")


def _place(record: logging.LogRecord) -> str:
    return f"line not shown, from {record.filename}:{record.lineno} in {record.funcName}"
