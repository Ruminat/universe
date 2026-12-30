CREATE TABLE api_mutations (
    revision INTEGER PRIMARY KEY REFERENCES change_log(revision),
    actor TEXT NOT NULL,
    before_value TEXT,
    after_value TEXT,
    restored_revision INTEGER REFERENCES change_log(revision)
);
CREATE TABLE api_requests (
    actor TEXT NOT NULL,
    request_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (actor, request_key)
);
CREATE TABLE api_agents (
    id TEXT PRIMARY KEY,
    token_hash BLOB NOT NULL UNIQUE CHECK(length(token_hash) = 32),
    scopes TEXT NOT NULL CHECK(json_valid(scopes)),
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    grant_key TEXT NOT NULL UNIQUE,
    grant_fingerprint TEXT NOT NULL
);
CREATE TABLE api_agent_audit (
    id INTEGER PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES api_agents(id),
    action TEXT NOT NULL,
    recorded_at INTEGER NOT NULL
);
CREATE INDEX change_log_kind_revision ON change_log(entity, revision);
