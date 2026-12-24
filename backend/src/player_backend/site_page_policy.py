"""Pure rules for the website the backend serves (docs/design/site.md, "Pages and their
addresses"; ADR 0002, section 5; ADR 0008, sections 1 and 6).

- The website is one page, `index.html`, whose script draws the page its address names. That
  page answers the addresses below and no other: each is a whole path, and the one address with
  a part that varies, a class, takes a canonical class id only. Any other path is a 404.
- The files it loads are served by their name in the build: the three of FILES, and the fonts
  by a lookup among the fonts the build holds.
- The web player page is its own bundle, `play/` in the site's build, at `/play` and under it.
- Everything carries the site's page headers (request_policy.response_headers). A page is
  `no-store`: what it shows is one person's, so a browser that keeps pages for Back and Forward
  does not keep it past a sign-out (#1318). The files it loads are the same for everyone and are
  revalidated, so a new version of the site shows without a stale copy.
"""

from __future__ import annotations

import re
from typing import Final

# Each fixed address of the table, the two that the page's script sends on (`/` to `/classes`,
# `/account` to `/account/sessions`) included, and the download page (docs/design/download.md).
ADDRESSES: Final = (
    "/",
    "/sign-in",
    "/classes",
    "/devices",
    "/pair",
    "/account",
    "/account/sessions",
    "/account/passkeys",
    "/account/links",
    "/account/data",
    "/link/source",
    "/download",
)
CLASS_ADDRESS: Final = "/classes/{class_id}"
PLAY_PATH: Final = "/play"
PLAY_FOLDER: Final = "play"
# The site's own files (web/build.mjs), each at `/<name>`. The last holds the download page's data.
FILES: Final = ("site.js", "site.css", "releases.json")
FONT_FOLDER: Final = "fonts"
# The one built file that is no script, style sheet or font (docs/design/download.md).
DATA_TYPES: Final = {"releases.json": "application/json"}
PAGE_CACHE: Final = "no-store"
CACHE: Final = "no-cache"

# As web/src/site/core/routes.ts reads it: lower case only, never folded or trimmed.
_CLASS_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def wants_not_found_page(path: str, accept: str) -> bool:
    """Whether a path no route has is answered with the site's page, which then says that the
    page is not there: when the client asks for a page, at an address that is not an API's, a
    file's (a last part with a `.`) or under one of the phone pages, whose headers differ."""
    if (
        path == "/api"
        or path.startswith(("/api/", "/control/", "/j/"))
        or "." in path.rpartition("/")[2]
    ):
        return False
    return any(kind.partition(";")[0].strip().lower() == "text/html" for kind in accept.split(","))


def is_class_id(value: str) -> bool:
    return _CLASS_ID.fullmatch(value) is not None
