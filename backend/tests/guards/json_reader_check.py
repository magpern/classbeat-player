"""Source guard: JSON from outside is read by one function (json_text_policy.py, #1324).

The scan reads the backend's source (not the tests) as a syntax tree and lists every use of a
name that decodes JSON: `json`'s own readers, a request's `json`, called or handed on, and
pydantic's, its `Json` type included. The module `json` is used only as `json.<name>`: handed on
or given a second name, its readers could not be followed, so that is listed as well. Each is
allowed only in the files of ALLOWED, exactly as often as listed there. Like
private_import_check.py, it is here against mistakes, not against source written to get round it.
"""

from __future__ import annotations

import ast
from collections import Counter
from pathlib import Path
from typing import Final

from tests.guards.query_module_check import Violation
from tests.guards.sql_source_check import source_files

READER: Final = "player_backend/json_text_policy.py"
# Names that decode JSON wherever they are used, and the modules that hold decoders.
DECODERS: Final = frozenset(
    {
        "loads",
        "JSONDecoder",
        "raw_decode",
        "from_json",
        "model_validate_json",
        "validate_json",
        "parse_raw",
        "parse_raw_as",
        # pydantic's type: a field of it decodes the text it is given.
        "Json",
    }
)
MODULES: Final = frozenset({"json", "jiter", "orjson", "ujson", "simplejson", "pydantic_core"})
# What a file may import from `json` by name: writers only.
WRITERS: Final = frozenset({"dumps", "dump", "JSONEncoder"})

ALLOWED: Final[dict[str, Counter[str]]] = {
    READER: Counter({"loads": 1}),
    # The contract lane's own files, from the repository.
    "player_backend/class_schemas.py": Counter({"loads": 1}),
    "player_backend/live/schemas.py": Counter({"loads": 2}),
    # The operator's setting.
    "player_backend/settings.py": Counter({"loads": 1}),
    # A signed-in body, read by its pydantic model, which has limits of its own.
    "player_backend/param_policy.py": Counter({"model_validate_json": 1}),
}


def _import_uses(node: ast.Import | ast.ImportFrom) -> list[str]:
    if isinstance(node, ast.Import):
        # `import json` alone is for writing; its readers are found where they are used.
        tops = [(a.name, a.name.split(".")[0]) for a in node.names]
        return [name for name, top in tops if top in MODULES and name != "json"]
    top = "" if node.level else (node.module or "").split(".")[0]
    if top == "pydantic":
        return [a.name for a in node.names if a.name in DECODERS or a.name == "*"]
    if top not in MODULES:
        return []
    return [a.name for a in node.names if node.module != "json" or a.name not in WRITERS]


def _json_names(tree: ast.Module) -> set[str]:
    imports = [node for node in ast.walk(tree) if isinstance(node, ast.Import)]
    return {a.asname or a.name for node in imports for a in node.names if a.name == "json"}


def uses(source: str, rel: str = "") -> list[tuple[int, str]]:
    """Every use of a JSON reader in `source`: its line and the name."""
    tree = ast.parse(source, filename=rel)
    named = _json_names(tree)
    # The names that stand before a `.`: `json` in `json.dumps`.
    owners = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import | ast.ImportFrom):
            found += [(node.lineno, name) for name in _import_uses(node)]
        elif isinstance(node, ast.Attribute) and node.attr in DECODERS:
            found.append((node.lineno, node.attr))
        elif isinstance(node, ast.Attribute) and node.attr == "load":
            # Other things load too: only `json`'s own.
            if isinstance(node.value, ast.Name) and node.value.id in named:
                found.append((node.lineno, "load"))
        elif isinstance(node, ast.Attribute) and node.attr == "json":
            if isinstance(node.ctx, ast.Load):
                found.append((node.lineno, "json()"))
        elif isinstance(node, ast.Name) and node.id in named and id(node) not in owners:
            if isinstance(node.ctx, ast.Load):
                found.append((node.lineno, f"the module {node.id}"))
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id == "getattr":
                names = [a.value for a in node.args[1:2] if isinstance(a, ast.Constant)]
                found += [
                    (node.lineno, str(n)) for n in names if n in DECODERS or n in ("json", "load")
                ]
    return found


def check_source(source: str, rel: str) -> list[Violation]:
    found = uses(source, rel)
    if Counter(name for _, name in found) == ALLOWED.get(rel, Counter()):
        return []
    listed = found or [(0, "none, though ALLOWED lists some")]
    return [Violation(rel, line, f"JSON reader outside {READER}: {name}") for line, name in listed]


def check_tree(src: Path) -> list[Violation]:
    files = source_files(src)
    return [v for rel in sorted(files) for v in check_source(files[rel], rel)]
