"""The text inside a decoded JSON value is valid Unicode (text_policy.py)."""

from __future__ import annotations

import json
from typing import Any

import pytest

from player_backend.text_policy import is_storable, is_unicode, texts_of

HALVES = ("\ud800", "\udbff", "\udc00", "\udfff")


def test_every_string_is_found_keys_included() -> None:
    value = {"a": ["b", {"c": "d"}, 1, None, True], "e": {"f": [["g"]]}}
    assert sorted(texts_of(value)) == list("abcdefg")
    assert list(texts_of("a")) == ["a"]


@pytest.mark.parametrize("half", HALVES)
def test_half_of_a_pair_is_refused_wherever_it_stands(half: str) -> None:
    spoiled: tuple[Any, ...] = (
        half,
        "a" + half + "b",
        {"key" + half: 1},
        {"key": {"deeper": [1, "text" + half]}},
        [[[half]]],
    )
    for value in spoiled:
        assert not is_unicode(value)
        assert not is_storable(value)


def test_every_character_and_an_escaped_pair_pass() -> None:
    every = "".join(chr(c) for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF)
    assert is_unicode({"text": every, every: None})
    assert is_unicode(json.loads(r'{"text": "\ud83d\udeb2"}'))
    assert is_unicode([1, None, False, {}])


def test_what_the_database_can_hold_has_no_nul() -> None:
    for value in ("a\x00", {"\x00": 1}, [{"a": ["\x00b"]}]):
        assert is_unicode(value) and not is_storable(value)
    assert is_storable({"a": ["b\x01", "\U0001f6b2", None]})


def test_a_deep_value_does_not_fail_the_walk() -> None:
    deep: list[Any] = []
    for _ in range(100_000):
        deep = [deep]
    assert is_unicode(deep)
