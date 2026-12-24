"""What Python itself would print on standard error while the server runs, written as log lines
instead: a warning, a thread that an error ended, and an error nothing could catch. Python's own
text holds messages, which can quote a request; these lines hold types and places."""

from __future__ import annotations

import logging
import sys
import threading
import warnings
from pathlib import PurePath
from typing import TextIO

_log = logging.getLogger("player_backend.process")


def _warning(
    message: Warning | str,
    category: type[Warning],
    filename: str,
    lineno: int,
    file: TextIO | None = None,
    line: str | None = None,
) -> None:
    place = "/".join(PurePath(filename).parts[-2:])
    _log.warning("%s at %s:%d", category.__name__, place, lineno)


def _thread_ended(ended: threading.ExceptHookArgs) -> None:
    if ended.exc_value is not None and not isinstance(ended.exc_value, SystemExit):
        _log.error("a thread ended with an error", exc_info=ended.exc_value)


def _not_caught(report: sys.UnraisableHookArgs) -> None:
    _log.error("an error that nothing could catch", exc_info=report.exc_value)


def take_process_reports() -> None:
    """For the server's process only: they are settings of the whole process."""
    warnings.showwarning = _warning
    threading.excepthook = _thread_ended
    sys.unraisablehook = _not_caught
