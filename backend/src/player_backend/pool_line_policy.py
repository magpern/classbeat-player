"""Pure rules for the lines of the database pool (psycopg_pool), known one by one like the
server's (log_line_policy.py). The driver's own words quote the database's address, and a
connection's text names its host and role: neither is written. An error is told by its kind or type.
"""

from __future__ import annotations

from typing import Final

POOL_LOGGER: Final = "psycopg.pool"

# The values of these are the pool's name, given by this backend, and numbers.
_WHOLE: Final = frozenset(
    {
        "pool %r is ready to use",
        "connection requested from %r",
        "connection given by %r",
        "returning connection to %r",
        "growing pool %r to %s",
        "shrinking pool %r to %s because %s unused connections in the last %s sec",
        "adding new connection to the pool",
        "not serving connection found broken",
        "discarding expired connection",
        "reconnection attempt in pool %r failed after %s sec",
        "pool %r closed",
        "couldn't stop thread %r within %s seconds",
    }
)
# Written without their one value, a connection.
_CONNECTION: Final = frozenset(
    {
        "discarding expired connection %s",
        "discarding broken connection: %s",
        "discarding closed connection: %s",
        "rolling back returned connection: %s",
        "closing returned connection: %s",
    }
)
# What is written instead, and which of the values is the error: its type follows.
_ERROR: Final = {
    "connection failed check: %s": ("connection failed check", 0),
    "error resetting connection: %s": ("error resetting connection", 0),
    "task run %s failed: %s: %s": ("task run failed", 2),
    "scheduled task run %s failed: %s: %s": ("scheduled task run failed", 2),
}
# The driver's and PostgreSQL's words for the reasons an operator can act on.
_KINDS: Final = (
    ("sign-in refused", ("authentication failed", "no pg_hba.conf entry")),
    ("host name not resolved", ("failed to resolve host", "could not translate host name")),
    ("connection refused", ("Connection refused",)),
)


def connection_error(error: object) -> str:
    """The kind of an error to connect, in fixed words, or its type."""
    text = str(error)
    for kind, words in _KINDS:
        if any(word in text for word in words):
            return kind
    return f"other ({type(error).__name__})"


def pool_line(message: object, values: tuple[object, ...]) -> str | None:
    """The line as it is written, or None for one that is not known."""
    if not isinstance(message, str):
        return None
    if message in _WHOLE:
        return message % values
    if message in _CONNECTION:
        return message.removesuffix(" %s").removesuffix(":")
    if message in _ERROR:
        what, at = _ERROR[message]
        return f"{what}: {type(values[at]).__name__}"
    if message == "error connecting in %r: %s":
        return f"error connecting in {values[0]!r}: {connection_error(values[1])}"
    return None
