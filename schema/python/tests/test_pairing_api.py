"""The answers that give a paired device its account (schema/pairing-api/v1): every example gets
the same verdict from the JSON Schema and the generated Pydantic model, and both answers carry
the account's stable id with one definition (present, missing and malformed)."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError
from vectors import V1, files, load

API = V1.parent.parent / "pairing-api" / "v1"
EXAMPLES = API / "examples"
NAMES = ("device", "token")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "generated" / "python"))

import pairing_api_device
import pairing_api_token

MODELS: dict[str, Any] = {
    "device": pairing_api_device.OwnDeviceAnswer,
    "token": pairing_api_token.PairingTokenAnswer,
}
ACCOUNT_ID = "11111111-1111-4111-8111-111111111111"


def accepted(name: str, doc: Any) -> bool:
    """The schema's verdict; the generated model must give the same one."""
    by_schema = Draft202012Validator(load(API / f"{name}.schema.json")).is_valid(doc)
    try:
        MODELS[name].model_validate(doc)
        by_model = True
    except ValidationError:
        by_model = False
    assert by_schema == by_model, (name, doc)
    return by_schema


def example(name: str) -> Any:
    return load(EXAMPLES / name / "valid" / "with-account-id.json")


def cases(kind: str) -> list[Any]:
    return [
        pytest.param(name, path, id=f"{name}/{path.name}")
        for name in NAMES
        for path in files(EXAMPLES / name / kind)
    ]


def test_every_schema_has_a_valid_and_an_invalid_example() -> None:
    schemas = sorted(p.name.removesuffix(".schema.json") for p in API.glob("*.schema.json"))
    assert schemas == list(NAMES)
    for name in NAMES:
        assert files(EXAMPLES / name / "valid"), name
        assert files(EXAMPLES / name / "invalid"), name


@pytest.mark.parametrize(("name", "path"), cases("valid"))
def test_valid_example_passes_and_round_trips(name: str, path: Path) -> None:
    doc = load(path)
    assert accepted(name, doc)
    assert MODELS[name].model_validate(doc).model_dump(mode="json") == doc


@pytest.mark.parametrize(("name", "path"), cases("invalid"))
def test_invalid_example_is_refused(name: str, path: Path) -> None:
    assert not accepted(name, load(path))


@pytest.mark.parametrize("name", NAMES)
def test_the_account_id_is_required(name: str) -> None:
    assert "account_id" in load(API / f"{name}.schema.json")["required"]
    assert MODELS[name].model_fields["account_id"].is_required()
    doc = example(name)
    del doc["account_id"]
    assert not accepted(name, doc)


def test_both_answers_define_the_account_id_alike() -> None:
    device, token = (load(API / f"{n}.schema.json")["properties"]["account_id"] for n in NAMES)
    assert device == token
    assert device["maxLength"] == 36


@pytest.mark.parametrize("name", NAMES)
def test_a_random_uuid_is_an_account_id(name: str) -> None:
    assert accepted(name, {**example(name), "account_id": str(uuid4())})


@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize(
    "bad",
    [
        None,
        42,
        "",
        [],
        "rider@example.com",
        ACCOUNT_ID.replace("-", ""),
        f"{{{ACCOUNT_ID}}}",
        f" {ACCOUNT_ID}",
        f"{ACCOUNT_ID}\n",
        "00000000-0000-0000-0000-000000000000",
        "11111111-1111-4111-c111-111111111111",
    ],
)
def test_a_malformed_account_id_is_refused(name: str, bad: object) -> None:
    assert not accepted(name, {**example(name), "account_id": bad})
