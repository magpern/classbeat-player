"""Pure rules for what a log line says of a request: its path and its method, as the app's own
routes write them. The access log and the line of a live handshake use the same rule."""

from __future__ import annotations

import re
from http import HTTPMethod
from typing import Final

OTHER: Final = "other"
METHODS: Final = frozenset(str(method) for method in HTTPMethod)
# The characters the app's own addresses are made of. Everything from the first other character
# on is left out, so nothing that starts a query, encoded any number of times, is followed.
_PATH = re.compile(r"/[A-Za-z0-9/._~-]*")


def path_only(address: str) -> str:
    found = _PATH.match(address)
    return OTHER if found is None else found.group()


def method_word(method: str) -> str:
    """The method, or a fixed word: a client may send any word as one."""
    return method if method in METHODS else OTHER
