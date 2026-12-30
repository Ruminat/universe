from contextlib import redirect_stdout
from io import StringIO
import json
import unittest
from unittest.mock import Mock, patch

from test_release import module


smoke = module("smoke")
ORIGIN = "https://universe.example"
ACCOUNT = "1" * 32
TOKEN = "2" * 64
CONTEXT = "3" * 64


def response(status, payload, **headers):
    fields = {"Cache-Control": "private, no-store", "Content-Type": "application/json", **headers}
    result = Mock(status=status)
    result.getheader.side_effect = fields.get
    result.read.return_value = json.dumps(payload).encode()
    return result


class SmokeTests(unittest.TestCase):
    def setUp(self):
        self.connection = Mock()
        self.probe = smoke.Smoke(self.connection, ORIGIN)
        self.output = StringIO()
        self.enterContext(redirect_stdout(self.output))

    def session(self, **fields):
        return response(200, {"authenticated": True, "userId": ACCOUNT, "context": CONTEXT, **fields})

    def summary(self):
        return response(200, {"kinds": {"document": {
            "count": 1,
            "items": [{"id": smoke.DOCUMENT_ID, "version": "known-version"}],
        }}})

    def record(self, version="known-version"):
        return response(200, {"items": [{
            "kind": "document",
            "id": smoke.DOCUMENT_ID,
            "version": version,
            "body": {"manifest": {"path": smoke.DOCUMENT_PATH}},
        }]})

    def test_first_card_uses_session_context_and_checks_version(self):
        self.connection.getresponse.side_effect = [self.session(), self.summary(), self.record()]
        self.probe.authenticated(TOKEN, ACCOUNT)
        method, path, body, headers = self.connection.request.call_args.args
        self.assertEqual((method, path), ("POST", "/api/v1/content/document/lookup"))
        self.assertEqual(json.loads(body), {"ids": [smoke.DOCUMENT_ID]})
        self.assertEqual(headers["Origin"], ORIGIN)
        self.assertEqual(headers["X-Universe-Session"], CONTEXT)
        self.assertIn("general_first_card_ms=", self.output.getvalue())
        self.assertNotIn(TOKEN, self.output.getvalue())
        self.assertNotIn(CONTEXT, self.output.getvalue())

    def test_wrong_owner_or_expired_session_never_reads_cards(self):
        for session in (
            self.session(legacyOwner=True),
            self.session(userId="4" * 32),
            self.session(authenticated=False),
        ):
            with self.subTest():
                self.connection.reset_mock()
                self.connection.getresponse.return_value = session
                with self.assertRaisesRegex(smoke.ProbeError, "synthetic account"):
                    self.probe.authenticated(TOKEN, ACCOUNT)
                self.assertEqual(self.connection.request.call_count, 1)

    def test_mismatched_version_fails(self):
        self.connection.getresponse.side_effect = [self.session(), self.summary(), self.record("older")]
        with self.assertRaisesRegex(smoke.ProbeError, "differs from the synthetic summary"):
            self.probe.authenticated(TOKEN, ACCOUNT)
        self.assertNotIn("general_first_card_ms=", self.output.getvalue())

    def test_cache_hit_is_allowed_for_static_html_only(self):
        hit = response(200, {}, **{"CF-Cache-Status": "HIT"})
        self.connection.getresponse.return_value = hit
        self.probe.request("web", "/", 200, static=True)
        with self.assertRaisesRegex(smoke.ProbeError, "unexpected edge cache hit"):
            self.probe.request("summary", "/api/v1/content-summary", 200, parse=True)

    def test_redirect_never_forwards_session(self):
        self.connection.getresponse.return_value = response(302, {}, Location="https://example.invalid/")
        with self.assertRaisesRegex(smoke.ProbeError, "expected HTTP 200"):
            self.probe.authenticated(TOKEN, ACCOUNT)
        self.assertEqual(self.connection.request.call_count, 1)

    def test_mcp_origin_check_distinguishes_worker_denial_and_unavailability(self):
        for status, body, valid in ((401, b"MCP bearer required\n", True),
                                    (401, b"Bearer required", False), (503, b"Unavailable", False)):
            with self.subTest(status=status, body=body):
                origin = response(status, {})
                origin.read.return_value = body
                self.connection.getresponse.side_effect = [response(200, {}), response(200, {"status": "ok"}),
                                                           response(401, {}), response(401, {}), origin,
                                                           response(200, {"resource": ORIGIN + "/mcp",
                                                                          "authorization_servers": [ORIGIN]})]
                if valid:
                    with patch.object(self.probe, "legacy_redirects"):
                        self.probe.public()
                else:
                    with self.assertRaisesRegex(smoke.ProbeError, "mcp-origin"):
                        self.probe.public()
                _, path, _, headers = self.connection.request.call_args_list[4].args
                self.assertEqual(path, "/mcp")
                self.assertEqual(headers["Authorization"], "Bearer universe-smoke-invalid")

    def test_legacy_redirect_preserves_path_and_query(self):
        self.connection.getresponse.side_effect = [
            response(308, {}, Location=ORIGIN + "/login?source=legacy%20bookmark"),
            response(308, {}, Location=ORIGIN + "/mcp"),
        ]
        with patch.object(smoke.http.client, "HTTPSConnection", return_value=self.connection):
            self.probe.legacy_redirects()
        self.assertIn("legacy redirects: HTTP 308", self.output.getvalue())
