"""Structured logging: one JSON object per line, passed through the redaction rules.

One handler writes every line of the process, the server's (uvicorn) too, and its filter holds the
rule on what a line may say (log_line_policy.py): no query string and no value of a setting.
"""

from __future__ import annotations

import contextlib
import copy
import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any, TextIO, cast

from player_backend.error_outline import error_outline
from player_backend.log_line_policy import NOT_SHOWN, is_own, line_of
from player_backend.log_redaction import redact

# Extra fields a log call may attach (`logger.info("...", extra={"fields": {...}})`). Only these
# keys are written; anything else in `fields` is dropped, so a header or a body cannot slip in.
ALLOWED_FIELDS = frozenset({"method", "path", "status", "duration_ms", "event"})


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": redact(record.getMessage()),
        }
        fields: object = record.__dict__.get("fields")
        if isinstance(fields, dict):
            for key, value in cast("dict[object, object]", fields).items():
                if isinstance(key, str) and key in ALLOWED_FIELDS:
                    entry[key] = redact(value) if isinstance(value, str) else value
        if record.exc_info and record.exc_info[1] is not None:
            # Types and places in the code only: a message or a source line can quote a value.
            entry["exception"] = type(record.exc_info[1]).__name__
            entry["trace"] = error_outline(record.exc_info[1])
        return json.dumps(entry, separators=(",", ":"), default=str)


class EdgeHandler(logging.StreamHandler[TextIO]):
    """Writes the process's lines. A line that cannot be written is told in fixed words: the
    library's own report prints the errors at hand with their messages."""

    def handleError(self, record: logging.LogRecord) -> None:
        with contextlib.suppress(Exception):
            sys.stderr.write(f"log line not written, from {record.filename}:{record.lineno}\n")


def edge_filter(record: logging.LogRecord) -> logging.LogRecord:
    """A copy of `record` with its message as it may be written, and without the values of it."""
    shown = copy.copy(record)
    shown.msg, shown.args = line_of(record), None
    from_level = logging.WARNING if shown.msg.startswith(NOT_SHOWN) else logging.ERROR
    if record.levelno >= from_level and not record.exc_info and not is_own(record.name):
        # A library that logs an error as text does it while it handles it: its type and place.
        shown.exc_info = sys.exc_info()
    return shown


def configure_logging(level: str) -> None:
    handler = EdgeHandler(sys.stdout)
    handler.addFilter(edge_filter)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    # Uvicorn sets up a handler of its own before it loads the app: its lines come here instead.
    for name in ("uvicorn", "uvicorn.error"):
        server = logging.getLogger(name)
        server.handlers[:] = []
        server.propagate = True
    # Uvicorn's access log writes the query string; ours writes the path only.
    logging.getLogger("uvicorn.access").disabled = True
