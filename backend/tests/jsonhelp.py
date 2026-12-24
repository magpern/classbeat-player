"""JSON texts at and beyond the reader's limits (json_text_policy.py), as members to put into an
object that is right in every other way: `{"x": ...` before what it holds."""

from __future__ import annotations

from typing import Final

# The depth every place but a publication allows.
DEPTH: Final = 16


def nested(levels: int) -> str:
    """The member `x`, that many arrays deep: one less than the object it is put into."""
    return '"x": ' + "[" * levels + "]" * levels


def with_member(text: str, member: str) -> str:
    """The JSON object `text` with `member` as its first."""
    assert text.startswith("{") and text != "{}"
    return "{" + member + ", " + text[1:]


# What no place takes, however small.
BEYOND: Final = {
    "half_a_pair": r'"x": "\ud800"',
    "half_a_pair_in_a_key": r'"x\udfff": 1',
    "integer_too_large": '"x": 9223372036854775808',
    "integer_too_small": '"x": -9223372036854775809',
    "integer_far_too_large": '"x": ' + "9" * 5000,
    "fraction_too_large": '"x": 1e999',
    "not_a_number": '"x": NaN',
    "infinity": '"x": -Infinity',
    "key_twice": '"x": 1, "x": 1',
    "key_twice_inside": '"x": [{"y": 1, "y": 2}]',
}
# And past the depth of every place but a publication.
BEYOND_SMALL: Final = {
    **BEYOND,
    "one_too_deep": nested(DEPTH),
    "far_too_deep": '"x": ' + "[" * 1000 + "]" * 1000,
}
# The limits themselves.
WITHIN: Final = {
    "depth": nested(DEPTH - 1),
    "wide": '"x": [' + "[], " * 500 + "{}]",
    "brackets_in_a_string": '"x": "' + r"\"[{\\" * 100 + '"',
    "pair": r'"x": "\ud83d\udeb2"',
    "integers": '"x": [9223372036854775807, -9223372036854775808]',
}
