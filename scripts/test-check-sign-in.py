"""Tests of docker/check-sign-in.py against a fake classbeat on the loopback address (#1305).

Run by scripts/test-backend-deploy.sh. HTTPS with a certificate made here by `openssl`, which the
script trusts through `SSL_CERT_FILE`; the script itself has no switch for tests. No network.
"""

from __future__ import annotations

import errno
import json
import os
import runpy
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import unittest
from http.server import BaseHTTPRequestHandler
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "backend/src"))
from backend_reads import read_settings  # noqa: E402
from fake_classbeat import Fake, reply  # noqa: E402
from player_backend.classbeat_settings import _endpoint, _https_origin  # noqa: E402
from player_backend.settings import SettingsError  # noqa: E402

SCRIPT = HERE.parent / "docker/check-sign-in.py"
SETTINGS = HERE.parent / "backend/src/player_backend/classbeat_settings.py"
PREFIX = "PLAYER_CLASSBEAT_"
SENTINEL = "SENTINEL-never-shown"
SCRIPT_MODULE = runpy.run_path(str(SCRIPT))
NAMES = ("ISSUER", "AUTHORIZE_URL", "TOKEN_URL", "KEYS_URL")


class CheckSignIn(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.folder = tempfile.TemporaryDirectory()
        folder = Path(cls.folder.name)
        cls.certificate, key = folder / "cert.pem", folder / "key.pem"
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"]
            + [
                "-nodes",
                "-days",
                "1",
                "-subj",
                "/CN=fake",
                "-addext",
                "subjectAltName=IP:127.0.0.1",
            ]
            + ["-keyout", str(key), "-out", str(cls.certificate)],
            check=True,
            capture_output=True,
        )
        cls.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        cls.context.load_cert_chain(cls.certificate, key)
        # Opening a pipe that nobody writes to never returns: a script that read the secret hangs.
        cls.secret_file = folder / "client_secret"
        os.mkfifo(cls.secret_file)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.folder.cleanup()

    def setUp(self) -> None:
        self.fake = Fake(self.context)
        self.addCleanup(self.fake.close)
        issuer = self.fake.origin
        self.published = {
            "issuer": issuer,
            "authorization_endpoint": issuer + "/oidc/authorize",
            "token_endpoint": issuer + "/oidc/token",
            "jwks_uri": issuer + "/oidc/jwks",
        }
        self.settings = {
            "ISSUER": issuer,
            "AUTHORIZE_URL": issuer + "/oidc/authorize",
            "TOKEN_URL": issuer + "/oidc/token",
            "KEYS_URL": issuer + "/oidc/jwks",
            "CLIENT_ID": "client-id-" + SENTINEL,
            "REDIRECT_URI": "https://player.invalid/" + SENTINEL,
            "CLIENT_SECRET_FILE": str(self.secret_file),
            "CLIENT_SECRET": SENTINEL,
        }
        self.publish(self.published)

    def publish(self, document: object) -> None:
        self.fake.answer = reply(200, json.dumps(document).encode())

    def run_script(self, *, trusted: bool = True) -> tuple[int, str]:
        env = {PREFIX + name: value for name, value in self.settings.items()}
        env["PATH"] = os.environ["PATH"]
        # A proxy that nothing listens on: the script must not use it.
        env["HTTPS_PROXY"] = env["https_proxy"] = "http://127.0.0.1:9"
        if trusted:
            env["SSL_CERT_FILE"] = str(self.certificate)
        done = subprocess.run(
            [sys.executable, "-I", "-"],
            input=SCRIPT.read_text(encoding="utf-8"),
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        output = done.stdout + done.stderr
        self.assertNotIn(SENTINEL, output)
        self.assertNotIn("Traceback", output)
        return done.returncode, output

    def refused(self, *, say: str) -> None:
        code, output = self.run_script()
        self.assertEqual(code, 2, output)
        self.assertIn(say, output)
        self.assertNotIn("agrees", output)

    def test_it_asks_for_the_document_only_and_sends_no_setting(self) -> None:
        code, output = self.run_script()
        self.assertEqual(code, 0, output)
        for name in NAMES:
            self.assertIn(f"agrees: {PREFIX}{name}\n", output)
        for name in ("CLIENT_ID", "CLIENT_SECRET_FILE", "REDIRECT_URI"):
            self.assertIn(PREFIX + name, output.split("not compared")[1])
        [(path, headers)] = self.fake.requests
        self.assertEqual(path, "/.well-known/openid-configuration")
        for text in (SENTINEL, "Authorization", str(self.secret_file)):
            self.assertNotIn(text, headers)

    def test_each_setting_that_differs_is_named(self) -> None:
        for name in NAMES[1:]:
            with self.subTest(name):
                right = self.settings[name]
                self.settings[name] = right + "-" + SENTINEL
                code, output = self.run_script()
                self.settings[name] = right
                self.assertEqual(code, 1, output)
                self.assertIn(f"DIFFERS: {PREFIX}{name}: classbeat publishes '{right}'", output)
                self.assertEqual(output.count("agrees: "), 3, output)

    def test_the_issuer_must_be_the_same_text(self) -> None:
        self.settings["ISSUER"] += "/"
        code, output = self.run_script()
        self.assertEqual(code, 1, output)
        self.assertIn(f"DIFFERS: {PREFIX}ISSUER: classbeat publishes", output)

    def test_a_missing_setting_or_field_differs(self) -> None:
        self.settings["TOKEN_URL"] = " "
        self.publish({**self.published, "jwks_uri": None})
        code, output = self.run_script()
        self.assertEqual(code, 1, output)
        self.assertIn(f"{PREFIX}TOKEN_URL is not set", output)
        self.assertIn(f"{PREFIX}KEYS_URL: classbeat publishes nothing as jwks_uri", output)

    def test_published_control_characters_are_escaped(self) -> None:
        self.publish({**self.published, "jwks_uri": "https://x\x1b[2J"})
        self.assertNotIn("\x1b", self.run_script()[1])

    def test_no_redirect_is_followed(self) -> None:
        other = Fake(self.context)
        self.addCleanup(other.close)
        other.answer = self.fake.answer
        for target in (other.origin + "/.well-known/openid-configuration", "/elsewhere"):
            for status in (301, 302, 303, 307, 308):
                with self.subTest(target=target, status=status):
                    self.fake.requests.clear()
                    self.fake.answer = reply(status, b"", Location=target)
                    self.refused(say="not followed")
                    self.assertEqual(len(self.fake.requests), 1)
        self.assertEqual(other.requests, [])

    def test_answers_that_are_no_document(self) -> None:
        big = json.dumps({**self.published, "filler": "x" * 65536}).encode()
        for answer, say in (
            (reply(500, b"{}"), "answered 500"),
            (reply(204, b""), "answered 204"),
            (reply(200, big), "larger than"),
            (reply(200, b"<html>"), "not JSON"),
            (reply(200, b"[" * 60000), "not JSON"),
            (reply(200, b"[]"), "not a discovery document"),
        ):
            with self.subTest(say):
                self.fake.answer = answer
                self.refused(say=say)

    def test_an_answer_that_trickles_is_given_up(self) -> None:
        def trickle(handler: BaseHTTPRequestHandler) -> None:
            handler.send_response(200)
            handler.end_headers()
            for _ in range(40):  # each byte well within the time limit, the whole far past it
                handler.wfile.write(b" ")
                handler.wfile.flush()
                time.sleep(0.5)

        self.fake.answer = trickle
        start = time.monotonic()
        self.refused(say="within 5 seconds")
        self.assertLess(time.monotonic() - start, 15)

    def test_a_certificate_that_is_not_trusted(self) -> None:
        code, output = self.run_script(trusted=False)
        self.assertEqual(code, 2, output)
        self.assertIn("certificate was not accepted: it is not from an authority", output)
        self.assertEqual(self.fake.requests, [])

    def test_a_value_the_backend_refuses_never_agrees(self) -> None:
        elsewhere = "https://other.example/oidc/token"
        self.settings["TOKEN_URL"] = elsewhere
        self.publish({**self.published, "token_endpoint": elsewhere})
        code, output = self.run_script()
        self.assertEqual(code, 1, output)
        self.assertIn(f"REFUSED: {PREFIX}TOKEN_URL", output)
        self.assertIn("not on the issuer's exact origin", output)
        self.assertIn("classbeat's own document publishes this value", output)
        self.assertNotIn(f"agrees: {PREFIX}TOKEN_URL", output)

    def test_the_rules_for_an_address_are_the_backends(self) -> None:
        issuer = "https://classbeat.example"
        for url in (
            issuer + "/oidc/token",
            issuer + ":8443/oidc/token",
            "https://Classbeat.example/oidc/token",
            "HTTPS://classbeat.example/oidc/token",
            "http://classbeat.example/oidc/token",
            "https://classbeat.example./oidc/token",
            "https://u@classbeat.example/oidc/token",
            "https://[::1]/oidc/token",
            issuer + "/oidc/token?x=1",
            issuer + "/oidc/token#x",
            issuer + "/oidc/ token",
            "https://other.example/oidc/token",
        ):
            with self.subTest(url):
                try:
                    _endpoint(url, "TOKEN_URL", _https_origin(issuer, "ISSUER"))
                    backend = True
                except SettingsError:
                    backend = False
                script = SCRIPT_MODULE["refusal"]("TOKEN_URL", url, issuer)
                self.assertEqual(script is None, backend, script)

    def test_each_kind_of_failed_connection_has_its_sentence(self) -> None:
        why = SCRIPT_MODULE["why_not_reached"]
        address = "10.1.2.3"
        for error, say in (
            (socket.gaierror(-2, address), "host name was not found"),
            (ConnectionRefusedError(errno.ECONNREFUSED, address), "was refused"),
            (TimeoutError(address), "within 5 seconds"),
            (OSError(errno.ENETUNREACH, address), "no network route"),
            (ConnectionResetError(errno.ECONNRESET, address), "closed without an answer"),
            (ssl.SSLError(1, address), "does that port speak HTTPS"),
            (ValueError(address), "failed (ValueError)"),
        ):
            with self.subTest(say):
                self.assertIn(say, why(error))
                self.assertNotIn(address, why(error))
        for code, say in ((10, "has expired"), (62, "another name"), (18, "authority")):
            error = ssl.SSLCertVerificationError(1, address)
            error.verify_code = code
            self.assertIn(say, why(error))

    def test_nothing_listens(self) -> None:
        self.settings["ISSUER"] = "https://127.0.0.1:9"
        self.refused(say="the connection was refused")

    def test_an_issuer_that_is_not_asked(self) -> None:
        host = self.fake.origin.removeprefix("https://")
        for issuer, say in (
            ("", "is not set"),
            (f"http://{host}", "must be an https://"),
            (f"https://user:{SENTINEL}@{host}", "must be an https://"),
            (f"https://{host}?x={SENTINEL}", "must be an https://"),
            (f"https://{host}:{SENTINEL}", "must be an https://"),
        ):
            with self.subTest(issuer):
                self.settings["ISSUER"] = issuer
                self.refused(say=say)
                self.assertEqual(self.fake.requests, [])

    def test_its_names_are_the_backends(self) -> None:
        asked = read_settings(SETTINGS.read_text(encoding="utf-8"), loader=True)[0]
        script = SCRIPT.read_text(encoding="utf-8")
        for name in asked - {PREFIX + "CLIENT_SECRET"}:
            self.assertIn(f'"{name.removeprefix(PREFIX)}"', script)


if __name__ == "__main__":
    unittest.main()
