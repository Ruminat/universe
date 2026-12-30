import importlib.util
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from threading import Barrier
import unittest
from unittest.mock import patch


def module(name):
    file = Path(__file__).resolve().parents[2] / "deploy/production" / (name + ".py")
    spec = importlib.util.spec_from_file_location(name, file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


backup = module("turso-snapshot")


class ReleaseTests(unittest.TestCase):
    def test_web_release_waits_for_vps_and_can_repair_old_mcp_proxy(self):
        script = Path(__file__).resolve().parents[2] / "deploy/deploy-web-production.sh"
        command = r'''
set -euo pipefail
export RELEASE_SHA=$3 GITHUB_STEP_SUMMARY="$2/summary"
git() {
  case "$1" in
    rev-parse) printf '/synthetic/.git\n' ;;
    --git-dir=*) [[ "$2" == merge-base || "$2" == diff ]] ;;
    *) return 1 ;;
  esac
}
curl() {
  local target=${!#} dest=/dev/null headers=/dev/null
  while (( $# )); do
    if [[ "$1" == --output ]]; then dest=$2; shift; fi
    if [[ "$1" == --dump-header ]]; then headers=$2; shift; fi
    shift
  done
  case "$target" in
    */api/health\?candidate=*)
      printf 'X-Universe-API-Release: %s\r\nX-Universe-Backend-Reuse: 1\r\n' "$serving"
      if [[ "$approved" == yes ]]; then printf 'X-Universe-Ready-Candidate: %s\r\n' "$RELEASE_SHA"; fi ;;
    */login) printf 200 ;;
    */api/v1/content/document) printf 401 ;;
    */mcp)
      if [[ ! -f "$fixture/switched" ]]; then printf 503; return; fi
      printf 'MCP bearer required\n' > "$dest"
      printf 401 ;;
    */) printf 'X-Universe-Release: %s\r\n' "$RELEASE_SHA" > "$headers" ;;
    *) return 1 ;;
  esac
}
npm() {
  printf '%s\n' "$*" >> "$fixture/npm"
  if [[ "$*" == *'versions deploy candidate@100%'* ]]; then touch "$fixture/switched"; fi
  if [[ "$*" == *'versions upload'* ]]; then touch "$WRANGLER_OUTPUT_FILE_PATH"; fi
}
jq() {
  if [[ "$1" == -er ]]; then printf previous; else printf candidate; fi
}
sleep() { SECONDS=$((SECONDS + 1201)); }
# Bash's source preserves the workflow's own initialization and exit behavior.
fixture=$2 serving=$4 approved=$5
source "$1"
'''
        for approved in ("no", "yes"):
            with self.subTest(approved=approved), tempfile.TemporaryDirectory() as path:
                result = subprocess.run(["bash", "-c", command, str(script), str(script),
                                         path, "b" * 40, "a" * 40, approved], capture_output=True, text=True)
                if approved == "no":
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("Timed out waiting", result.stderr)
                    self.assertFalse((Path(path) / "npm").exists())
                else:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertIn("Live Worker version", (Path(path) / "summary").read_text())

    def test_backend_reuse_requires_same_inputs_and_a_reusable_ancestor(self):
        script = Path(__file__).resolve().parents[2] / "deploy/production/release-state.sh"
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)

            def git(*args):
                return subprocess.check_output(["git", "-C", path, *args], text=True).strip()

            def commit(file, contents):
                dest = root / file
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(contents)
                git("add", file)
                git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", file)
                return git("rev-parse", "HEAD")

            git("init", "-q")
            serving = commit("apps/api/main.go", "unchanged backend")
            web = commit("apps/web/app.js", "frontend edit")
            api = commit("apps/api/main.go", "backend edit")
            git("checkout", "--quiet", "--detach", web)
            toolchain = commit("mise.toml", "new Go version")
            git("checkout", "--quiet", "--detach", web)
            builder = commit("deploy/production/build-backend.sh", "new build flags")
            git("checkout", "--quiet", "--detach", serving)
            sibling = commit("README.md", "same backend, different lineage")
            command = 'source "$1"; backend_matches "$2" "$3" "$4" "$5"'
            for active, candidate, reusable, matches in (
                (serving, web, True, True), (serving, web, False, False), (serving, serving, False, True),
                (serving, api, True, False), (serving, toolchain, True, False), (serving, builder, True, False),
                (sibling, web, True, False),
            ):
                with self.subTest(active=active, candidate=candidate, reusable=reusable):
                    headers = f"X-Universe-API-Release: {active}\r\n"
                    if reusable:
                        headers += "x-universe-backend-reuse: 1\r\n"
                    result = subprocess.run(["bash", "-c", command, "fixture", str(script),
                                             str(root / ".git"), active, candidate, headers])
                    self.assertEqual(result.returncode == 0, matches)

            command = 'source "$1"; backend_approved "$2" "$3" "$4"'
            headers = f"X-Universe-API-Release: {serving}\r\nX-Universe-Backend-Reuse: 1\r\n"
            for candidate, approval, expected in (
                (web, "", False), (web, sibling, False), (web, web, True),
                (api, api, False), (serving, "", True),
            ):
                with self.subTest(candidate=candidate, approval=approval):
                    result = subprocess.run(["bash", "-c", command, "fixture", str(script),
                                             str(root / ".git"), candidate,
                                             headers + f"X-Universe-Ready-Candidate: {approval}\r\n"])
                    self.assertEqual(result.returncode == 0, expected)

            command = 'source "$1"; release_follows_live "$2" "$3" "$4"'
            state = root / "state"
            state.mkdir()
            (state / "repository.git").symlink_to(root / ".git")
            approval = state / "history-cutover"
            for active, candidate, approved_pair, allowed in (
                (serving, web, None, True),
                (sibling, web, None, False),
                (sibling, web, (sibling, api), False),
                (sibling, web, (serving, web), False),
                (sibling, web, (sibling, web), True),
            ):
                with self.subTest(active=active, candidate=candidate, approval=approved_pair):
                    approval.unlink(missing_ok=True)
                    if approved_pair:
                        approval.write_text(" ".join(approved_pair) + "\n")
                    result = subprocess.run(["bash", "-c", command, "fixture", str(script),
                                             str(state), active, candidate], capture_output=True)
                    self.assertEqual(result.returncode == 0, allowed, result.stderr)

    def test_cutover_drains_mcp_before_api_and_waits_only_for_older_api(self):
        script = Path(__file__).resolve().parents[2] / "deploy/production/release-state.sh"
        command = r'''
set -euo pipefail
source "$1"
sleep() { printf 'wait %s\n' "$1"; }
systemctl() {
  printf '%s\n' "$*"
  [[ "$2" != "$failure" ]]
}
failure=$3
stop_release_services "$2" mcp api
'''
        for headers, wait in (("x-universe-api-shutdown: graceful\r\n", False),
                              ("X-Universe-API-Shutdown: unsupported\r\n", True), ("", True)):
            with self.subTest(headers=headers):
                result = subprocess.run(["bash", "-c", command, "fixture", str(script), headers, ""],
                                        check=True, capture_output=True, text=True)
                self.assertEqual(result.stdout.splitlines(), (["wait 10"] if wait else []) + ["stop mcp", "stop api"])
        failed_mcp = subprocess.run(["bash", "-c", command, "fixture", str(script),
                                    "X-Universe-API-Shutdown: graceful\r\n", "mcp"], capture_output=True, text=True)
        self.assertNotEqual(failed_mcp.returncode, 0)
        self.assertEqual(failed_mcp.stdout.splitlines(), ["stop mcp"])

    def test_reconciles_only_the_ready_release_serving_traffic(self):
        script = Path(__file__).resolve().parents[2] / "deploy/production/release-state.sh"
        old, candidate = "a" * 40, "b" * 40
        for serving, ready, frozen in ((candidate, "204", False), (old, "204", False),
                                       (candidate, "503", False), (candidate, "204", True)):
            with self.subTest(serving=serving, ready=ready, frozen=frozen), tempfile.TemporaryDirectory() as path:
                state, root = Path(path) / "state", Path(path) / "root"
                state.mkdir()
                root.mkdir()
                (state / "live").write_text(old + "\n")
                (state / "failed-cutover").write_text(candidate + "\n")
                if frozen:
                    (root / "maintenance").touch()
                command = r'''
set -euo pipefail
source "$1"
curl() {
  case "${!#}" in
    */api/health) printf 'X-Universe-API-Release: %s\r\n' "$serving" ;;
    */internal/ready) printf '%s' "$ready" ;;
    *) return 1 ;;
  esac
}
serving=$4 ready=$5 reconcile_release "$2" "$3"
'''
                subprocess.run(["bash", "-c", command, "fixture", str(script), str(state), str(root), serving, ready],
                               check=True, capture_output=True)
                recovered = serving == candidate and ready == "204" and not frozen
                self.assertEqual((state / "live").read_text().strip(), candidate if recovered else old)
                self.assertEqual((state / "failed-cutover").exists(), not recovered)

    def test_parallel_snapshots_require_both_verifications(self):
        directory = Path("/synthetic")
        for failing in (None, "universe", "mcp"):
            barrier = Barrier(2, timeout=5)

            def take_snapshot(name, env, prefix, dest):
                barrier.wait()
                if name == failing:
                    raise ValueError("private SQL dump contents")

            with self.subTest(failing=failing), patch.object(backup, "snapshot", side_effect=take_snapshot) as snap:
                if failing is None:
                    backup.snapshot_all(directory)
                else:
                    with self.assertRaises(SystemExit) as caught:
                        backup.snapshot_all(directory)
                    self.assertEqual(str(caught.exception), f"Failed to restore or verify {failing} (ValueError)")
                self.assertCountEqual(
                    [call.args for call in snap.call_args_list],
                    [("universe", backup.ROOT / "api.env", "TURSO_", directory),
                     ("mcp", backup.ROOT / "mcp.env", "TURSO_MCP_", directory)],
                )

    def test_restore_compares_with_source(self):
        source = sqlite3.connect(":memory:")
        self.addCleanup(source.close)
        source.executescript("CREATE TABLE storage_schema(name TEXT); INSERT INTO storage_schema VALUES('mcp');"
                             "CREATE TABLE records(id INTEGER PRIMARY KEY AUTOINCREMENT, body BLOB);"
                             "INSERT INTO records(body) VALUES(X'0027ff');")
        dump = "\n".join(source.iterdump()).encode()
        with tempfile.TemporaryDirectory() as path:
            env = Path(path) / "env"
            env.write_text("TURSO_DATABASE_URL=libsql://example.invalid\nTURSO_AUTH_TOKEN=test\n")
            def query(_host, _token, sql):
                return source.execute(sql).fetchall()
            def fake_request(_host, _token, req_path, body=None):
                if req_path == "/v2/pipeline" and body is not None:
                    results = []
                    for item in body["requests"]:
                        if item["type"] == "execute":
                            rows = [[{"value": str(v)} for v in row] for row in source.execute(item["stmt"]["sql"]).fetchall()]
                            results.append({"type": "ok", "response": {"result": {"rows": rows}}})
                        else:
                            results.append({"type": "ok"})
                    return json.dumps({"results": results}).encode()
                return dump
            with patch.object(backup, "request", side_effect=fake_request), patch.object(backup, "query", side_effect=query):
                dest = Path(path) / "restored"
                dest.mkdir()
                backup.snapshot("mcp", env, "TURSO_", dest)
                restored = sqlite3.connect(dest / "mcp.sqlite")
                try:
                    self.assertEqual(restored.execute("SELECT body FROM records").fetchone(), (b"\x00\x27\xff",))
                finally:
                    restored.close()
                source.execute("DELETE FROM records")
                stale = Path(path) / "stale"
                stale.mkdir()
                with self.assertRaisesRegex(ValueError, "row counts"):
                    backup.snapshot("mcp", env, "TURSO_", stale)

    def test_schema_010_needs_a_distinct_compatible_live_release(self):
        script = Path(__file__).resolve().parents[2] / "deploy/production/schema-010-phase.sh"
        old, candidate, checksum = "a" * 40, "b" * 40, "c" * 64
        headers = f"HTTP/1.1 200 OK\r\nx-universe-api-release: {old}\r\n"
        def phase(source, target=candidate):
            return subprocess.run([str(script), old, target, checksum], input=source, text=True, capture_output=True)
        self.assertEqual(phase(headers).stdout.strip(), "prepare")
        compatible = headers + f"x-universe-schema-010: {checksum}\r\n"
        self.assertEqual(phase(compatible).stdout.strip(), old)
        for result in (phase(""), phase(compatible, old), phase(headers.replace(old, candidate)),
                       phase(compatible.replace(checksum, "f" * 64))):
            self.assertNotEqual(result.returncode, 0)
