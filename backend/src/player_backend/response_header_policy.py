"""The headers a response gets, chosen from its path and the deployment's prefix (ADR 0002,
section 5; ADR 0005, section 8; ADR 0007, section 5; #284, #290). Pure: strings in, a dict out.

- The headers follow the path the router matched (route_path_policy.py): the companion page's
  own under `/control`, the rider page's under `/j`, the page headers everywhere else.
- `X-Content-Type-Options: nosniff` on every answer, set here whatever branch chose the rest
  (#1331). The phone pages' own table names it too, with the same value; it is sent once.
- `Cache-Control: no-store` when the routed path or the full path is a never-stored path, so a
  prefix that is itself the start of an API path (`root_path="/api"`) cannot take it off.
  It only ever replaces a weaker cache rule; nothing here removes a header.
- A page (HTML) whose answer states no caching is `no-store`, whoever routed it: caching a page
  is what has to be asked for (#1328).
"""

from __future__ import annotations

from typing import Final

from player_backend.control_page_policy import control_headers, is_control_path
from player_backend.request_policy import NEVER_STORED, response_headers
from player_backend.rider_page_policy import is_rider_path, rider_headers
from player_backend.route_path_policy import routed_path

# A browser takes an answer for what its content type says, and for nothing else.
EVERY_ANSWER: Final = {"X-Content-Type-Options": "nosniff"}
PAGE_TYPES: Final = frozenset({"text/html", "application/xhtml+xml"})


def unstated_cache(content_type: str | None) -> dict[str, str]:
    """The caching of an answer that states none: `no-store` for a page, else nothing."""
    kind = (content_type or "").partition(";")[0].strip().lower()
    return {"Cache-Control": "no-store"} if kind in PAGE_TYPES else {}


def headers_for(path: str, root_path: str, site_origin: str) -> dict[str, str]:
    """The headers of a response to `path` (the full path, prefix included) under `root_path`."""
    routed = routed_path(path, root_path)
    if is_control_path(routed):
        headers = control_headers(routed, site_origin)
    elif is_rider_path(routed):
        headers = rider_headers(routed, site_origin)
    else:
        headers = response_headers(routed)
    # Either path is enough, whichever branch chose the rest (#339).
    if path.startswith(NEVER_STORED) or routed.startswith(NEVER_STORED):
        headers["Cache-Control"] = "no-store"
    return {**headers, **EVERY_ANSWER}
