#!/usr/bin/env python3
"""Probe the public edge and, when configured, one synthetic General card."""

import argparse
import http.client
import json
import os
import re
import sys
import time


PRODUCTION_HOST = "universe.shrek-labs.dev"
LEGACY_HOST = "universe.shrek-labs.ru"
DOCUMENT_ID = "universe-monitor"
DOCUMENT_PATH = "synthetic/universe-monitor.pdf"
MAX_JSON = 256 * 1024


class ProbeError(Exception):
    pass


class Smoke:
    def __init__(self, connection, origin):
        self.connection = connection
        self.origin = origin

    def request(self, step, path, expected, *, headers=None, payload=None, parse=False, static=False, expected_body=None):
        sent_headers = {"Accept": "application/json, text/html;q=0.9"}
        sent_headers.update(headers or {})
        body = None
        if payload is not None:
            sent_headers["Content-Type"] = "application/json"
            body = json.dumps(payload)

        started = time.monotonic()
        try:
            self.connection.request("POST" if body is not None else "GET", path, body, sent_headers)
            response = self.connection.getresponse()
            header_ms = round((time.monotonic() - started) * 1000)
            print(f"{step}: HTTP {response.status}, headers_ms={header_ms}", flush=True)
            if response.status != expected:
                raise ProbeError(f"{step}: expected HTTP {expected}")
            cache = (response.getheader("Cache-Control") or "").lower().split(",")
            if "no-store" not in {item.strip() for item in cache}:
                raise ProbeError(f"{step}: missing no-store")
            if not static and (response.getheader("CF-Cache-Status") or "").strip().upper() == "HIT":
                raise ProbeError(f"{step}: unexpected edge cache hit")
            if not parse:
                if expected_body is not None and response.read(len(expected_body) + 1) != expected_body:
                    raise ProbeError(f"{step}: unexpected response from origin")
                self.connection.close()
                return
            if (response.getheader("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
                raise ProbeError(f"{step}: expected JSON")
            data = response.read(MAX_JSON + 1)
            if len(data) > MAX_JSON:
                raise ProbeError(f"{step}: response exceeds fixture size")
            result = json.loads(data)
            if not isinstance(result, dict):
                raise ProbeError(f"{step}: expected a JSON object")
            return result
        except (OSError, http.client.HTTPException, ValueError):
            self.connection.close()
            raise ProbeError(f"{step}: transport error or invalid response") from None
        except ProbeError:
            self.connection.close()
            raise

    def public(self):
        self.request("web", "/", 200, static=True)
        health = self.request("api-health", "/api/health", 200, parse=True)
        if health.get("status") != "ok":
            raise ProbeError("api-health: unexpected response")
        self.request("private-boundary", "/api/v1/content-summary", 401)
        self.request("mcp-boundary", "/mcp", 401)
        self.request("mcp-origin", "/mcp", 401, headers={"Authorization": "Bearer universe-smoke-invalid"},
                     expected_body=b"MCP bearer required\n")
        resource = self.request("mcp-resource", "/.well-known/oauth-protected-resource/mcp", 200, parse=True)
        if resource.get("resource") != self.origin + "/mcp" or resource.get("authorization_servers") != [self.origin]:
            raise ProbeError("mcp-resource: unexpected resource or authorization server")
        self.legacy_redirects()

    def legacy_redirects(self):
        connection = http.client.HTTPSConnection(LEGACY_HOST, timeout=8)
        try:
            for path in ("/login?source=legacy%20bookmark", "/mcp"):
                connection.request("GET", path)
                response = connection.getresponse()
                if response.status != 308 or response.getheader("Location") != self.origin + path:
                    raise ProbeError("legacy-redirect: expected the new origin with the original path and query")
                response.read()
            print("legacy redirects: HTTP 308", flush=True)
        except (OSError, http.client.HTTPException):
            raise ProbeError("legacy-redirect: transport error") from None
        finally:
            connection.close()

    def authenticated(self, token, account):
        started = time.monotonic()
        headers = {"Cookie": f"__Host-universe={token}"}
        session = self.request("session", "/api/login/session", 200, headers=headers, parse=True)
        context = session.get("context")
        if (
            session.get("authenticated") is not True
            or session.get("legacyOwner", False) is not False
            or session.get("userId") != account
            or not isinstance(context, str)
            or not re.fullmatch(r"[0-9a-f]{64}", context)
        ):
            raise ProbeError("session: expected the configured synthetic account")
        headers["X-Universe-Session"] = context
        summary = self.request("summary", "/api/v1/content-summary", 200, headers=headers, parse=True)
        try:
            documents = summary["kinds"]["document"]
            card, = documents["items"]
            version = card["version"]
            if (
                documents["count"] != 1
                or card["id"] != DOCUMENT_ID
                or not isinstance(version, str)
                or not version
            ):
                raise ValueError
        except (KeyError, TypeError, ValueError):
            raise ProbeError("summary: expected exactly the synthetic document") from None
        batch = self.request(
            "first-card",
            "/api/v1/content/document/lookup",
            200,
            headers={**headers, "Origin": self.origin},
            payload={"ids": [DOCUMENT_ID]},
            parse=True,
        )
        try:
            record, = batch["items"]
            if (
                record["kind"] != "document"
                or record["id"] != DOCUMENT_ID
                or record["version"] != version
                or record["body"]["manifest"]["path"] != DOCUMENT_PATH
            ):
                raise ValueError
        except (KeyError, TypeError, ValueError):
            raise ProbeError("first-card: response differs from the synthetic summary") from None
        print(f"general_first_card_ms={round((time.monotonic() - started) * 1000)}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-only", action="store_true")
    args = parser.parse_args()
    token = os.environ.get("UNIVERSE_MONITOR_SESSION", "")
    account = os.environ.get("UNIVERSE_MONITOR_ACCOUNT_ID", "")
    smoke = Smoke(http.client.HTTPSConnection(PRODUCTION_HOST, timeout=8), f"https://{PRODUCTION_HOST}")
    try:
        smoke.public()
        if not args.public_only:
            if not re.fullmatch(r"[0-9a-f]{64}", token) or not re.fullmatch(r"[0-9a-f]{32}", account):
                raise ProbeError("synthetic session and account ID are required")
            smoke.authenticated(token, account)
    except ProbeError as error:
        print(f"Universe smoke failed: {error}", file=sys.stderr)
        return 1
    finally:
        smoke.connection.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
