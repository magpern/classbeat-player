"""Pure rules for a JSON text from outside that the backend reads itself: the parts of a signed
token, an answer of classbeat, a passkey's client data, a live message, a publication.

One function reads them all, within the limits its caller states: the size, how deep arrays and
objects may stand in each other, and whether the database must be able to hold the strings. The
depth is counted before the text is decoded, so no text can bring the decoder to its own end.
For every text: UTF-8 (or another encoding JSON's decoder knows) and strings that are valid
Unicode, no key twice in an object, no `NaN` or `Infinity`, integers of 64 bits and fractions
that are finite. Anything else is one error, `BadJson`, which the caller turns into the ordinary
refusal of its place. The other bodies are read by the web framework or by pydantic.

tests/guards/test_guard_json_reader.py holds the backend to it.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from typing import Final

from player_backend.text_policy import is_storable, is_unicode

INTEGER_MIN: Final = -(2**63)
INTEGER_MAX: Final = 2**63 - 1

# A string, or one that never ends (so a text is passed over once, whatever it holds), or a
# bracket outside a string.
_STRING_OR_BRACKET: Final = re.compile(r'"[^"\\]*+(?:\\.[^"\\]*+)*+"?|[\[\]{}]', re.DOTALL)


class BadJson(ValueError):
    """The text is not JSON within the limits. Carries nothing of it."""


@dataclass(frozen=True)
class Limits:
    # The largest text, in bytes (UTF-8 for a text that is already decoded).
    size: int
    # The most arrays and objects inside each other: `{"a": [1]}` is 2 deep.
    depth: int
    # Whether the database must be able to hold every string (no U+0000).
    storable: bool = False
    # Whether every number is an integer, written without a fraction or an exponent.
    integers_only: bool = False


def _within_depth(text: str, limit: int) -> bool:
    if text.count("[") + text.count("{") <= limit:
        return True
    depth = 0
    for found in _STRING_OR_BRACKET.finditer(text):
        first = text[found.start()]
        if first in "[{":
            depth += 1
            if depth > limit:
                return False
        elif first in "]}":
            depth -= 1
    return True


def _no_twice(pairs: list[tuple[str, object]]) -> dict[str, object]:
    # A key given twice would make the meaning depend on the reader.
    out = dict(pairs)
    if len(out) != len(pairs):
        raise BadJson
    return out


def _refused(_text: str) -> object:
    raise BadJson


def _integer(text: str) -> int:
    value = int(text)
    if not INTEGER_MIN <= value <= INTEGER_MAX:
        raise BadJson
    return value


def _fraction(text: str) -> float:
    value = float(text)
    if not math.isfinite(value):
        raise BadJson
    return value


def read_json(raw: bytes | str, limits: Limits) -> object:
    """The value in `raw`, or `BadJson`."""
    size = len(raw) if isinstance(raw, bytes) else len(raw.encode("utf-8", "surrogatepass"))
    if size > limits.size:
        raise BadJson
    try:
        text = raw.decode(json.detect_encoding(raw)) if isinstance(raw, bytes) else raw
        if not _within_depth(text, limits.depth):
            raise BadJson
        value: object = json.loads(
            text,
            object_pairs_hook=_no_twice,
            parse_int=_integer,
            parse_float=_refused if limits.integers_only else _fraction,
            parse_constant=_refused,
        )
    except (ValueError, RecursionError):
        raise BadJson from None
    if not (is_storable(value) if limits.storable else is_unicode(value)):
        raise BadJson
    return value
