"""Tests of backend_reads.py, on the backend's own modules and on changed copies of them (#1305).

Run by scripts/test-backend-deploy.sh. No network, no Docker, nothing outside the repository.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from backend_reads import read_settings  # noqa: E402

SOURCE = HERE.parent / "backend/src/player_backend"
LOADERS = ("settings.py", "smtp_settings.py", "classbeat_settings.py")
OWNER_ONLY = ("admin.py", "db/migrate.py")
OWNER_URL = {"PLAYER_DATABASE_OWNER_URL"}
CLASSBEAT = {
    "PLAYER_CLASSBEAT_" + name
    for name in (
        "ISSUER",
        "CLIENT_ID",
        "CLIENT_SECRET",
        "CLIENT_SECRET_FILE",
        "REDIRECT_URI",
        "AUTHORIZE_URL",
        "TOKEN_URL",
        "KEYS_URL",
    )
}
# Where a new line goes: the first line of `from_env` that takes the mapping.
TAKES = "source = os.environ if env is None else env\n"


def module(name: str) -> str:
    return (SOURCE / name).read_text(encoding="utf-8")


def inside(name: str, line: str) -> str:
    """The loader `name` with `line` added inside `from_env`."""
    text = module(name)
    assert text.count(TAKES) == 1, name
    return text.replace(TAKES, f"{TAKES}        {line}\n")


def loader(text: str) -> tuple[set[str], list[str]]:
    return read_settings(text, loader=True)


class Reads(unittest.TestCase):
    def test_the_backend_as_it_is(self) -> None:
        for name in LOADERS:
            self.assertEqual(loader(module(name))[1], [], name)
        for name in OWNER_ONLY:
            self.assertEqual(
                read_settings(module(name), loader=False, direct=OWNER_URL), (OWNER_URL, []), name
            )

    def test_names_made_from_a_prefix_and_a_loop_are_told(self) -> None:
        self.assertEqual(loader(module("classbeat_settings.py"))[0], CLASSBEAT)

    def test_a_read_under_a_condition_is_seen(self) -> None:
        for name in LOADERS:
            for line in (
                'if source.get("PLAYER_LOG_LEVEL"): source.get("PLAYER_NEWOPT")',
                'x = source["PLAYER_NEWOPT"] if False else ""',
                'x = False and "PLAYER_NEWOPT" in source',
            ):
                names, wrong = loader(inside(name, line))
                self.assertIn("PLAYER_NEWOPT", names, f"{name}: {line}")
                self.assertEqual(wrong, [], line)

    def test_naming_the_environment_fails_in_every_module(self) -> None:
        lines = (
            'x = os.environ.get("PLAYER_NEWOPT")',
            'x = os.environ["PLAYER_NEWOPT"]',
            'x = os.getenv("PLAYER_NEWOPT")',
            'x = "PLAYER_NEWOPT" in os.environ',
            'o = os; x = o.environ.get("PLAYER_NEWOPT")',
            'o = os; x = o.getenv("PLAYER_NEWOPT")',
            'x = st.os.environ["PLAYER_NEWOPT"]',
            'x = posix.environ[b"PLAYER_NEWOPT"]',
            'x = __import__("os").environ.get("PLAYER_NEWOPT")',
            "x = dict(os.environ)",
            'os.putenv("PLAYER_NEWOPT", "1")',
            "from os import environ",
            "from posix import environ as e",
            "from os import getenvb as g",
            "import os.environ",
        )
        for line in lines:
            changed = [(name, loader(inside(name, line))) for name in LOADERS]
            for name in OWNER_ONLY:
                text = f"{module(name)}\n{line}\n"
                changed.append((name, read_settings(text, loader=False, direct=OWNER_URL)))
            changed.append(("a new module", read_settings(f"import os\n{line}\n", loader=False)))
            for name, (_, wrong) in changed:
                self.assertEqual(len(wrong), 1, f"{name}: {line}: {wrong}")
                self.assertIn("names the environment", wrong[0])

    def test_the_listed_name_is_allowed_only_where_said(self) -> None:
        text = 'import os\nx = os.environ.get("PLAYER_DATABASE_OWNER_URL")\n'
        self.assertEqual(read_settings(text, loader=False, direct=OWNER_URL)[1], [])
        self.assertEqual(len(read_settings(text, loader=False)[1]), 1)
        self.assertEqual(len(loader(text)[1]), 1)

    def test_other_uses_of_the_mapping_fail(self) -> None:
        for line in (
            'x = dict(source.items()).get("PLAYER_NEWOPT")',
            'if False: x = [v for k, v in source.items() if k == "PLAYER_NEWOPT"]',
            'x = any(k.startswith("PLAYER_") and v == "1" for k, v in source.items())',
            'x = any(k == "PLAYER_NEWOPT" and v.strip() for k, v in source.items())',
            'x = [k.startswith("PLAYER_") and v.strip() for k, v in source.items()]',
            "x = source.items()",
            "for key in source: pass",
            "helper(source)",
            "helper(env)",
            "other = source",
            "x = source.copy()",
            "x = source == {}",
            "x = source.get(site_origin)",
        ):
            self.assertEqual(len(loader(inside("classbeat_settings.py", line))[1]), 1, line)


if __name__ == "__main__":
    unittest.main()
