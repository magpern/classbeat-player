"""Guard: every JSON text from outside that the backend decodes goes through one reader
(json_reader_check.py; #1324)."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.guards.json_reader_check import ALLOWED, READER, check_source, check_tree
from tests.guards.sql_source_check import source_files

SRC = Path(__file__).resolve().parents[2] / "src"
OUTSIDE = "player_backend/routes.py"


def test_backend_source_passes_the_guard() -> None:
    files = source_files(SRC)
    assert set(ALLOWED) <= set(files)
    assert [str(v) for v in check_tree(SRC)] == []


@pytest.mark.parametrize(
    "snippet",
    [
        "import json\njson.loads(body)",
        "import json\njson.load(file)",
        "import json as j\nj.loads(body)",
        "import json as j\nj.load(file)",
        "import json\nread = json.loads",
        "from json import loads",
        "from json import loads as read",
        "from json import dumps, loads",
        "from json import *",
        "from json import decoder",
        "from json.decoder import JSONDecoder",
        "import json.decoder",
        "import json\njson.JSONDecoder().decode(body)",
        "decoder.raw_decode(body)",
        "import json\ngetattr(json, 'loads')(body)",
        "import orjson",
        "from pydantic_core import from_json",
        "Model.model_validate_json(body)",
        "adapter.validate_json(body)",
        "async def f(request):\n    return await request.json()",
        "answer = response.json()",
        "from pydantic import Json",
        "from pydantic import BaseModel, Json as Text",
        "from pydantic.types import Json",
        "from pydantic import *",
        "import pydantic\nfield: pydantic.Json[int]",
        "import pydantic as p\nfield: p.Json",
        "from pydantic import parse_raw_as",
        "from pydantic.deprecated.tools import parse_raw_as as read",
        "import pydantic\npydantic.parse_raw_as(Model, body)",
        "import json\nl = json\nl.load(file)",
        "import json as j\nl: object = j",
        "import json\nl, n = json, 1",
        "import json\nread(json)",
        "async def f(request):\n    return await read(request.json)",
        "read = response.json",
    ],
)
def test_the_scan_refuses_each_reader(snippet: str) -> None:
    assert check_source(snippet + "\n", OUTSIDE) != []


@pytest.mark.parametrize(
    "snippet",
    [
        "import json\njson.dumps(value)",
        "from json import dumps",
        "from player_backend.json_text_policy import read_json\nread_json(raw, limits)",
        "text = 'json.loads'",
        "# json.loads(body)",
        "raw.decode('utf-8')",
        "import json\nqueries.load(name)",
        "from pydantic import BaseModel, Field",
        "type Json = dict[str, object]\nvalue: Json = {}",
        "from player_backend.classbeat_policy import Json\nvalue: Json = {}",
        "import json\njson.dumps(value).encode()",
        "import json\nwrite = json.dumps",
    ],
)
def test_the_scan_permits_writers_and_the_one_reader(snippet: str) -> None:
    assert check_source(snippet + "\n", OUTSIDE) == []


def test_a_listed_file_has_its_listed_uses_only() -> None:
    once, twice = "import json\njson.loads(a)\n", "import json\njson.loads(a)\njson.loads(b)\n"
    assert check_source(once, READER) == []
    assert check_source(twice, READER) != []
    assert check_source("", READER) != []
