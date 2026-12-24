"""Walks the website as the backend serves it: every address of the spec's table and `/play`, every
file those pages load (read from what is served, not from a list), and every file of the build.
`faults` says in words what is wrong; an empty list is a pass.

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
# Pages with a spec of their own (download.md; ADR 0008), beside those of site.md's table.
OTHER_PAGES: Final = ("/download", "/play")
HEADERS: Final = {
    "content-security-policy": (
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ),
    "referrer-policy": "no-referrer",
    "cache-control": "no-cache",
}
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


def spec_addresses(spec: str) -> list[str]:
    """The addresses of site.md's table, "Pages and their addresses", with a class id put in."""
    section = spec.split("## Pages and their addresses", 1)[1].split("\n## ", 1)[0]
    cells = [line.split("|")[2] for line in section.splitlines() if line.startswith("|")]
    found = [a for cell in cells for a in re.findall(r"`(/[^`#?]*)", cell)]
    return sorted({a.replace("{id}", CLASS_ID) for a in found})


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


def _file_faults(address: str, answer: Answer, want_type: str) -> list[str]:
    status, headers, body = answer
    if status != 200:
        return [f"{address}: {status}"]
    wrong = [
        f"{address}: {name} is {headers.get(name)!r}"
        for name, value in {**HEADERS, "content-type": want_type}.items()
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


def main(spec: str, built: str) -> int:
    """`built`: the build's files, one to a line, as the image's web stage lists them."""
    from player_backend.app import create_app
    from player_backend.settings import Settings

    names = built.split()
    pages = [*spec_addresses(Path(spec).read_text("utf-8")), *OTHER_PAGES]
    fetch = asgi_fetch(create_app(Settings.from_env(), live_recheck=None))
    found = faults(fetch, pages, names)
    if len(pages) < 10 or not set(_PAGES) <= set(names):
        found.append(f"too little to check: {pages}, {names}")
    print("\n".join(found) or f"{len(pages)} addresses and {len(names)} files served")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
