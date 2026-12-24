"""The rules for what a log line says (log_line_policy.py, error_outline.py), without a server."""

from __future__ import annotations

import io
import json
import logging

import pytest

from player_backend.error_outline import MAX_ERRORS, MAX_PLACES, error_outline
from player_backend.log_line_policy import line_of, path_only
from player_backend.logging_setup import EdgeHandler, JsonFormatter, edge_filter

MARK = "markedquery"


def _record(name: str, msg: object, *args: object) -> logging.LogRecord:
    return logging.LogRecord(name, logging.ERROR, "/srv/lib/some.py", 7, msg, args, None, "f")


@pytest.mark.parametrize("name", ["player_backend", "player_backend.live", "psycopg.pool"])
def test_an_own_line_is_written_as_it_is(name: str) -> None:
    assert line_of(_record(name, "event %s", "ended")) == "event ended"


@pytest.mark.parametrize(
    "record",
    [
        _record("uvicorn.error", f"new line about /x?{MARK}"),
        _record("uvicorn.error", "new line about %s", f"/x?{MARK}"),
        _record("uvicorn.error", "ASGI callable should return None, but returned '%s'.", MARK),
        _record("uvicorn.error", OSError(MARK)),
        _record("uvicorn.error", [MARK]),
        _record("uvicorn.error", "Started server process [%d]", MARK),
        _record("uvicorn.error", '%s - "WebSocket %s" %d', "client", f"/x?{MARK}"),
        _record("asyncio", f"Exception in callback f('{MARK}')"),
        _record("player_backend_other", MARK),
        _record("psycopg", MARK),
    ],
)
def test_any_other_line_says_where_it_came_from(record: logging.LogRecord) -> None:
    assert line_of(record) == "line not shown, from some.py:7 in f"


@pytest.mark.parametrize("cut", ["?", "%3F", "%3f", "#", "%23"])
def test_a_path_ends_at_its_query(cut: str) -> None:
    assert path_only(f"/api/live/ws{cut}{MARK}?{MARK}") == "/api/live/ws"


def test_the_written_line_keeps_the_level_the_logger_and_the_error() -> None:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.addFilter(edge_filter)
    handler.setFormatter(JsonFormatter())
    record = _record("uvicorn.error", "new line about %s", MARK)
    try:
        raise ValueError(MARK)
    except ValueError as error:
        record.exc_info = (ValueError, error, error.__traceback__)
    handler.handle(record)
    entry = json.loads(stream.getvalue())
    assert (entry["level"], entry["logger"]) == ("ERROR", "uvicorn.error")
    assert entry["exception"] == entry["trace"][0] == "ValueError"
    assert "in test_the_written_line_keeps" in entry["trace"][1]
    assert MARK not in stream.getvalue()
    assert record.args == (MARK,)  # the record itself is left to other handlers


def test_a_line_that_cannot_be_written_is_told_in_fixed_words(
    capsys: pytest.CaptureFixture[str],
) -> None:
    closed = io.StringIO()
    closed.close()
    try:
        raise ValueError(MARK)
    except ValueError:
        EdgeHandler(closed).handle(_record("player_backend", "about %s", MARK))
    assert capsys.readouterr().err == "log line not written, from some.py:7\n"


def _raised(error: BaseException, cause: BaseException | None = None) -> BaseException:
    try:
        raise error from cause
    except BaseException as caught:
        return caught


def test_an_outline_names_causes_and_groups_and_no_message() -> None:
    inner = _raised(KeyError(MARK), OSError(MARK))
    outline = error_outline(_raised(ExceptionGroup(MARK, [inner, TypeError(MARK)])))  # pyright: ignore[reportArgumentType]
    kinds = [line for line in outline if not line.startswith("at ")]
    assert kinds == ["ExceptionGroup", "holding KeyError", "holding TypeError", "caused by OSError"]
    assert MARK not in "".join(outline)


def test_an_outline_is_bounded() -> None:
    def deep(left: int) -> None:
        if left == 0:
            raise ValueError
        deep(left - 1)

    error: BaseException = ValueError()
    try:
        deep(50)
    except ValueError as caught:
        error = caught
    places = [line for line in error_outline(error) if line.startswith("at ")]
    assert len(places) == MAX_PLACES and places[-1].endswith("in deep")

    first = error
    for _ in range(20):
        error = _raised(ValueError(), error)
    first.__cause__ = error  # and a circle
    kinds = [line for line in error_outline(error) if not line.startswith("at ")]
    assert len(kinds) == MAX_ERRORS
