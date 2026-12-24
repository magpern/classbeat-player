"""Whether a database address can be used, asked before anything connects with it.

An address that is read otherwise than it was meant (an unescaped character of the password, for
example) puts a part of the password into the host, the port or the database's name. So these are
held to the characters they may have. The answer is yes or no: the driver's reason quotes the
address.
"""

from __future__ import annotations

import re

import psycopg
from psycopg.conninfo import conninfo_to_dict

# Names, addresses and socket folders, several separated by commas; an IPv6 scope has a `%`.
_HOST = re.compile(r"[A-Za-z0-9_./:%,-]*")


def address_can_be_read(conninfo: str) -> bool:
    try:
        parts = conninfo_to_dict(conninfo)
    except (psycopg.Error, UnicodeError):
        return False
    host, port, name = (str(parts.get(key) or "") for key in ("host", "port", "dbname"))
    return (
        _HOST.fullmatch(host) is not None
        and "@" not in name
        and all(_is_port(one) for one in port.split(","))
    )


def _is_port(text: str) -> bool:
    if not text:
        return True  # the default
    return re.fullmatch(r"[0-9]{1,5}", text) is not None and 1 <= int(text) <= 65535
