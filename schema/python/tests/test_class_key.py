"""A published `source_class_id` holds no control character (Unicode category Cc), the rule the
backend has for a path. Twin of ts/test/class-key.test.ts."""

from __future__ import annotations

import sys
from pathlib import Path
from unicodedata import category

import pytest
from vectors import CLASS_SCHEMA, PUBLICATION_SCHEMA

from classformat import check_publication

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "generated" / "python"))

from publication_model import Publication
from pydantic import ValidationError

CONTROLS = [chr(c) for c in range(sys.maxunicode + 1) if category(chr(c)) == "Cc"]
# Every other character of the first 256, and some beyond that look like nothing or like a line.
OTHERS = [chr(c) for c in range(256) if category(chr(c)) != "Cc"]
OTHERS += ["\u200b", "\u2028", "\u2029", "\ufeff", "\U0001f6b4"]


def placed(char: str) -> list[str]:
    return [char, char + "key", "ke" + char + "y", "key" + char]


def removal(key: str) -> dict[str, object]:
    return {"source_class_id": key, "publication_number": 1, "removed": True}


def test_the_control_characters_are_the_65_the_schema_names() -> None:
    assert CONTROLS == [chr(c) for c in (*range(0x20), *range(0x7F, 0xA0))]


@pytest.mark.parametrize("mode", ["strict", "reader"])
def test_the_schema_refuses_each_control_character_and_no_other(mode) -> None:
    def found(key: str) -> list[tuple[str, str]]:
        return check_publication(CLASS_SCHEMA, PUBLICATION_SCHEMA, removal(key), mode)

    for char in CONTROLS:
        for key in placed(char):
            assert ("schema", "/source_class_id") in found(key), ascii(key)
    for char in OTHERS:
        for key in placed(char):
            assert found(key) == [], ascii(key)


def test_the_generated_model_refuses_each_control_character_and_no_other() -> None:
    for char in CONTROLS:
        for key in placed(char):
            with pytest.raises(ValidationError):
                Publication.model_validate(removal(key))
    for char in OTHERS:
        for key in placed(char):
            assert Publication.model_validate(removal(key)).source_class_id == key
