"""Walks the website as the backend serves it: every address the site has and `/play`, every
file those pages load (read from what is served, not from a list), and every file of the build.
Then every built file of the phone pages, `/control` and `/j`. `faults` and `phone_faults`
say in words what is wrong; an empty list is a pass.

Used two ways: by test_site_pages.py, and, as a script, by scripts/test-backend-deploy.sh inside
the backend image, which has no test package. So this file imports the standard library only,
but for the app itself in `main`.
"""

from __future__ import annotations

import asyncio
import re
import sys
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any, Final
from urllib.parse import urljoin, urlsplit

type Answer = tuple[int, Mapping[str, str], bytes]
type Fetch = Callable[[str], Answer]

CLASS_ID: Final = "0b9f3c1e-7a52-4d0c-9d1f-2f6b1c3a4e5d"
# The web player page is a bundle of its own (ADR 0008), not one of the site's addresses.
PLAY: Final = "/play"
# With it a browser refuses a script, style sheet or font whose content type is not its own.
NOSNIFF: Final = {"x-content-type-options": "nosniff"}
HEADERS: Final = {
    "content-security-policy": (
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ),
    "referrer-policy": "no-referrer",
    "cache-control": "no-cache",
    **NOSNIFF,
}
# A page shows one person's things, so no browser keeps it; the files it loads are anyone's.
PAGE_HEADERS: Final = {**HEADERS, "cache-control": "no-store"}
TYPES: Final = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",
    ".json": "application/json",
}
# A page's own address in the build, and where it is served instead of its file name.
_PAGES: Final = {"index.html": "/classes", "play/index.html": "/play"}
_HTML_REF: Final = re.compile(r"""\b(?:href|src)\s*=\s*["']([^"']+)["']""")
_CSS_REF: Final = re.compile(r"""url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+["']([^"']+)["']""")
_JS_REF: Final = re.compile(r"""["'`](/[\w./-]+\.(?:js|css|json|woff2))["'`]""")


def table_faults(site: Iterable[str], backend: Iterable[str]) -> list[str]:
    """`site`: the addresses of web/src/site/core/routes.ts, a class's with `{id}`; `backend`:
    those of site_page_policy.py. A page one of them has and the other has not is a fault."""
    left, right = {a.replace("{id}", "{class_id}") for a in site}, set(backend)
    return [
        *(f"{a}: a page of the site the backend does not serve" for a in sorted(left - right)),
        *(f"{a}: served, but no page of the site" for a in sorted(right - left)),
    ]


def references(address: str, media_type: str, body: bytes) -> set[str]:
    """What the file at `address` loads, as absolute paths; another origin stays a full address."""
    text = body.decode("utf-8", errors="replace")
    if media_type == TYPES[".html"]:
        found = _HTML_REF.findall(text)
    elif media_type == TYPES[".css"]:
        found = [a or b for a, b in _CSS_REF.findall(text)]
    elif media_type == TYPES[".js"]:
        found = _JS_REF.findall(text)
    else:
        return set()
    return {urljoin(address, ref) for ref in found if not ref.startswith("data:")}


def _file_faults(
    address: str, answer: Answer, want_type: str, headers_of: Mapping[str, str] | None = None
) -> list[str]:
    status, headers, body = answer
    want = headers_of or (PAGE_HEADERS if want_type == TYPES[".html"] else HEADERS)
    if status != 200:
        return [f"{address}: {status}"]
    wrong = [
        f"{address}: {name} is {headers.get(name)!r}"
        for name, value in {**want, "content-type": want_type}.items()
        if headers.get(name) != value
    ]
    return wrong if body else [*wrong, f"{address}: empty"]


def faults(fetch: Fetch, addresses: Iterable[str], built: Iterable[str]) -> list[str]:
    """`built` names every file of the site's build, by its path inside `web/dist/site/`."""
    found: list[str] = []
    pages = list(addresses)
    waiting = {address: TYPES[".html"] for address in pages}
    seen: set[str] = set()
    while waiting:
        address, want_type = waiting.popitem()
        seen.add(address)
        answer = fetch(address)
        found += _file_faults(address, answer, want_type)
        if answer[0] != 200:
            continue
        loads = references(address, want_type, answer[2])
        if address in pages and not loads:
            found.append(f"{address}: loads no file")
        for path in loads - seen:
            if urlsplit(path).netloc:
                found.append(f"{address}: loads {path} from another origin")
            else:
                waiting[path] = TYPES.get(Path(path).suffix, "a type the site does not serve")
    for name in built:
        address = _PAGES.get(name, "/" + name)
        found += _file_faults(address, fetch(address), TYPES.get(Path(name).suffix, "unknown"))
    found += [f"/{n}: a page by its file name" for n in _PAGES if fetch("/" + n)[0] != 404]
    return sorted(set(found))


def phone_faults(fetch: Fetch, base: str, built: Iterable[str]) -> list[str]:
    """`built` names every file of the page's build, by its path inside its folder. Each is served
    with its own type, or it is a fault: a kind of file without a type is a 404. The page's other
    headers are its own (test_control_page.py, test_rider_page.py)."""
    found: list[str] = []
    for name in built:
        address = base if name == "index.html" else f"{base}/{name}"
        want_type = TYPES.get(Path(name).suffix, "unknown")
        found += _file_faults(address, fetch(address), want_type, NOSNIFF)
    return sorted(found)


def files_in(folder: Path) -> list[str]:
    """Every file of a build, by its path inside `folder`."""
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())


def asgi_fetch(app: Any) -> Fetch:
    """GETs handed to the app as a server would: no socket, no lifespan, so no database."""

    def fetch(address: str) -> Answer:
        sent: list[dict[str, Any]] = []

        async def receive() -> dict[str, Any]:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: dict[str, Any]) -> None:
            sent.append(message)

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": address,
            "raw_path": address.encode(),
            "root_path": "",
            "query_string": b"",
            "headers": [(b"host", b"player.example.com")],
            "client": ("127.0.0.1", 1),
            "server": ("player.example.com", 80),
        }
        asyncio.run(app(scope, receive, send))
        start = next(m for m in sent if m["type"] == "http.response.start")
        headers = {k.decode().lower(): v.decode() for k, v in start["headers"]}
        return start["status"], headers, b"".join(m.get("body", b"") for m in sent)

    return fetch


def main(site: str, built: str) -> int:
    """The site's addresses and the build's files, one to a line, as the image's web stage has
    them. The phone pages' files are listed here: the image takes both folders whole."""
    from player_backend.app import create_app
    from player_backend.control_page import CONTROL_DIR, RIDER_DIR
    from player_backend.settings import Settings
    from player_backend.site_page_policy import ADDRESSES, CLASS_ADDRESS

    names, addresses = built.split(), site.split()
    pages = [*(a.replace("{id}", CLASS_ID) for a in addresses), PLAY]
    fetch = asgi_fetch(create_app(Settings.from_env(), live_recheck=None))
    found = table_faults(addresses, (*ADDRESSES, CLASS_ADDRESS)) + faults(fetch, pages, names)
    if len(pages) < 10 or not set(_PAGES) <= set(names):
        found.append(f"too little to check: {pages}, {names}")
    phone_files = 0
    for base, folder in (("/control", CONTROL_DIR), ("/j", RIDER_DIR)):
        phone = files_in(folder)
        phone_files += len(phone)
        found += phone_faults(fetch, base, phone)
        if not {".html", ".js", ".css", ".woff2"} <= {Path(name).suffix for name in phone}:
            found.append(f"{base}: too little to check: {phone}")
    served = f"{len(pages)} addresses and {len(names)} files served, {phone_files} phone page files"
    print("\n".join(found) or served)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
