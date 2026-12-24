"""Pure rules for the text inside a decoded JSON value: what the backend stores, compares or
passes on is valid Unicode.

JSON's escapes can name half of a surrogate pair alone, and Python's decoder keeps it as a
character of the string. It is no character of Unicode and has no UTF-8 form, so a caller refuses
the value before it uses it. pydantic's models refuse it themselves; what the backend decodes
itself goes through json_text_policy.py. PostgreSQL's text and jsonb cannot hold U+0000 either,
so what goes to the database is held to `is_storable`.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Any, Final

_SURROGATE: Final = re.compile("[\ud800-\udfff]")


def texts_of(value: Any) -> Iterator[str]:
    """Every string in a decoded JSON value, the objects' keys included."""
    # A loop, not recursion: the parser already accepted the depth, and a walk must not fail on it.
    stack: list[Any] = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, str):
            yield item
        elif isinstance(item, dict):
            stack.extend(item.items())  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
        elif isinstance(item, (list, tuple)):
            stack.extend(item)  # pyright: ignore[reportUnknownArgumentType]


def is_unicode(value: Any) -> bool:
    """Whether every string in a decoded JSON value is valid Unicode (no lone surrogate)."""
    return not any(_SURROGATE.search(text) for text in texts_of(value))


def is_storable(value: Any) -> bool:
    """Whether PostgreSQL can hold every string in a decoded JSON value: valid Unicode, and no
    U+0000."""
    return is_unicode(value) and not any("\x00" in text for text in texts_of(value))
