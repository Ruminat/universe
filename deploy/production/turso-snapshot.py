"""Restore a database-scoped Turso SQL export into SQLite and check the copy."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import os
from pathlib import Path
import shlex
import sqlite3
from urllib.parse import urlsplit

ROOT = Path("/srv/universe-cutover-c724659")


def request(host, token, path, payload=None):
    conn = http.client.HTTPSConnection(host, timeout=60)
    try:
        conn.request("GET" if payload is None else "POST", path,
                     body=None if payload is None else json.dumps(payload),
                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"Turso returned HTTP {response.status}")
        return response.read()
    finally:
        conn.close()


def query(host, token, sql):
    payload = {"requests": [{"type": "execute", "stmt": {"sql": sql}}, {"type": "close"}]}
    result = json.loads(request(host, token, "/v2/pipeline", payload))["results"][0]
    if result["type"] != "ok":
        raise ValueError("verification query failed")
    return [tuple(v.get("value") for v in row) for row in result["response"]["result"]["rows"]]


def table_counts(host, token, tables):
    if not tables:
        return []
    requests = [
        {"type": "execute", "stmt": {"sql": 'SELECT count(*) FROM "' + n.replace('"', '""') + '"'}}
        for n in tables
    ]
    requests.append({"type": "close"})
    results = json.loads(request(host, token, "/v2/pipeline", {"requests": requests}))["results"][:-1]
    out = []
    for result in results:
        if result["type"] != "ok":
            raise ValueError("verification query failed")
        out.append(int(result["response"]["result"]["rows"][0][0]["value"]))
    return out


def snapshot(kind, env_file, prefix, directory):
    env = {}
    for line in env_file.read_text().splitlines():
        key, sep, value = line.partition("=")
        if sep and key in (prefix + "DATABASE_URL", prefix + "AUTH_TOKEN"):
            env[key] = shlex.split(value)[0]
    url = urlsplit(env[prefix + "DATABASE_URL"])
    if url.scheme not in ("libsql", "https") or not url.hostname or url.username or url.password:
        raise ValueError("invalid database endpoint")
    token = env[prefix + "AUTH_TOKEN"]
    dest = directory / (kind + ".sqlite")
    if dest.exists():
        raise ValueError("restore destination already exists")
    dump = request(url.netloc, token, "/dump")
    db = sqlite3.connect(dest)
    try:
        db.executescript(dump.decode())
        if db.in_transaction or db.execute("select name from storage_schema").fetchall() != [(kind,)]:
            raise ValueError("incomplete export or wrong database")
        if db.execute("pragma integrity_check").fetchall() != [("ok",)] or db.execute("pragma foreign_key_check").fetchone():
            raise ValueError("database integrity check failed")
        # A syntactically restorable dump could still omit a table, a trigger or rows.
        schema = "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name"
        inventory = db.execute(schema).fetchall()
        if query(url.netloc, token, schema) != inventory:
            raise ValueError("exported schema differs from live schema")
        seq = "SELECT name, CAST(seq AS TEXT) FROM sqlite_sequence ORDER BY name"
        if query(url.netloc, token, seq) != db.execute(seq).fetchall():
            raise ValueError("revision counters changed during export")
        tables = [name for typ, name, _, _ in inventory if typ == "table"]
        local_counts = [
            db.execute('SELECT count(*) FROM "' + n.replace('"', '""') + '"').fetchone()[0]
            for n in tables
        ]
        if table_counts(url.netloc, token, tables) != local_counts:
            raise ValueError("row counts changed during export")
    finally:
        db.close()


def snapshot_all(directory):
    databases = (("universe", "api.env", "TURSO_"), ("mcp", "mcp.env", "TURSO_MCP_"))
    with ThreadPoolExecutor(max_workers=len(databases)) as pool:
        pending = {
            name: pool.submit(snapshot, name, ROOT / env, prefix, directory)
            for name, env, prefix in databases
        }
        for name, result in pending.items():
            try:
                result.result()
            except Exception as error:
                # SQL parser errors and HTTP bodies may contain private data.
                raise SystemExit(f"Failed to restore or verify {name} ({type(error).__name__})") from None


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    snapshot_all(args.directory)
