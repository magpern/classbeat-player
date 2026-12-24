"""An error as a log line may hold it: the types and the places in the code, outermost error
first, each with what caused it. Never a message or a value, which can quote a request."""

from __future__ import annotations

from pathlib import PurePath
from types import TracebackType
from typing import Final

MAX_ERRORS: Final = 6
MAX_PLACES: Final = 12  # of each error, the innermost


def error_outline(error: BaseException) -> list[str]:
    lines: list[str] = []
    seen: set[int] = set()
    waiting: list[tuple[str, BaseException]] = [("", error)]
    while waiting and len(seen) < MAX_ERRORS:
        relation, current = waiting.pop(0)
        if id(current) in seen:
            continue
        seen.add(id(current))
        lines.append(relation + type(current).__name__)
        lines += _places(current.__traceback__)
        if isinstance(current, BaseExceptionGroup):
            group: tuple[BaseException, ...] = current.exceptions  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
            waiting += [("holding ", inner) for inner in group]
        if current.__cause__ is not None:
            waiting.append(("caused by ", current.__cause__))
        elif current.__context__ is not None:  # `from None` too: a type and a place hide nothing
            waiting.append(("while handling ", current.__context__))
    return lines


def _places(traceback: TracebackType | None) -> list[str]:
    places: list[str] = []
    while traceback is not None:
        code = traceback.tb_frame.f_code
        file = "/".join(PurePath(code.co_filename).parts[-2:])
        places.append(f"at {file}:{traceback.tb_lineno} in {code.co_name}")
        traceback = traceback.tb_next
    return places[-MAX_PLACES:]
