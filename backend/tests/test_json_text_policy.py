"""The one reader of JSON texts from outside (json_text_policy.py)."""

from __future__ import annotations

import json

import pytest

from player_backend.json_text_policy import BadJson, Limits, read_json
from tests.jsonhelp import BEYOND_SMALL, DEPTH, WITHIN, with_member

LIMITS = Limits(size=16 * 1024, depth=DEPTH)
RIGHT = '{"a": 1}'


@pytest.mark.parametrize("member", BEYOND_SMALL.values(), ids=BEYOND_SMALL)
def test_a_text_beyond_a_limit_is_refused(member: str) -> None:
    text = with_member(RIGHT, member)
    for raw in (text, text.encode()):
        with pytest.raises(BadJson) as refused:
            read_json(raw, LIMITS)
        assert str(refused.value) == ""  # nothing of the text


@pytest.mark.parametrize("member", WITHIN.values(), ids=WITHIN)
def test_a_text_at_the_limits_is_read_as_json_reads_it(member: str) -> None:
    text = with_member(RIGHT, member)
    assert read_json(text, LIMITS) == read_json(text.encode(), LIMITS) == json.loads(text)


def test_the_size_is_counted_in_bytes() -> None:
    text = '"é"'
    assert read_json(text, Limits(size=4, depth=0)) == "é"
    for raw in (text, text.encode()):
        with pytest.raises(BadJson):
            read_json(raw, Limits(size=3, depth=0))


@pytest.mark.parametrize("opened", ["[", '{"a":', '[{"a":'])
def test_the_depth_is_refused_before_the_text_is_decoded(
    monkeypatch: pytest.MonkeyPatch, opened: str
) -> None:
    def decode(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("decoded")

    monkeypatch.setattr(json, "loads", decode)
    with pytest.raises(BadJson):
        read_json(opened * 500_000, Limits(size=4_000_000, depth=1000))


def test_the_decoders_own_end_is_a_refusal_too() -> None:
    with pytest.raises(BadJson):
        read_json("[" * 500_000 + "]" * 500_000, Limits(size=1_000_000, depth=1_000_000))


@pytest.mark.parametrize(
    "raw",
    [b"", b"not json", b"[1", b"[1,]", b"\xff", b'"\xed\xa0\x80"', b'"a', b'"\\', b"]", b'[[""x]]'],
)
def test_what_is_not_json_is_refused(raw: bytes) -> None:
    for limits in (LIMITS, Limits(size=100, depth=0)):
        with pytest.raises(BadJson):
            read_json(raw, limits)


def test_a_nul_is_refused_where_the_database_holds_the_text() -> None:
    text = r'{"a": "\u0000"}'
    assert read_json(text, LIMITS) == {"a": "\x00"}
    with pytest.raises(BadJson):
        read_json(text, Limits(size=100, depth=1, storable=True))


def test_a_fraction_is_refused_where_every_number_is_an_integer() -> None:
    integers = Limits(size=100, depth=1, integers_only=True)
    assert read_json("[1, -2]", integers) == [1, -2]
    for text in ("[1.5]", "[1.0]", "[1e0]"):
        assert read_json(text, LIMITS)
        with pytest.raises(BadJson):
            read_json(text, integers)
