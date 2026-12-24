"""Pure rules for the website the backend serves (docs/design/site.md, "Pages and their
addresses"; ADR 0002, section 5; ADR 0008, sections 1 and 6).

- The website is one page, `index.html`, whose script draws the page its address names. That
  page answers the addresses below and no other: each is a whole path, and the one address with
  a part that varies, a class, takes a canonical class id only. Any other path is a 404.
- The files it loads are served by their name under `/`, by the rule all built pages share
  (control_page_policy.asset_type), and the release data by its exact name.
- The web player page is its own bundle, `play/` in the site's build, at `/play` and under it.
- Everything carries the site's page headers (request_policy.response_headers) and is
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
# The one built file that is no script, style sheet or font (docs/design/download.md).
DATA_TYPES: Final = {"releases.json": "application/json"}
CACHE: Final = "no-cache"
METHODS: Final = ("GET", "HEAD")

# As web/src/site/core/routes.ts reads it: lower case only, never folded or trimmed.
_CLASS_ID: Final = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def is_class_id(value: str) -> bool:
    return _CLASS_ID.fullmatch(value) is not None


def asset_address(relative: str) -> str | None:
    """Where a file of the site's build is served; None for the player page's, which its own
    table holds."""
    return None if relative.startswith(PLAY_FOLDER + "/") else "/" + relative
