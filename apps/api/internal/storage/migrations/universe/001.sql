CREATE TABLE content_items (
    kind TEXT NOT NULL CHECK (kind IN ('document','trip','event','medicine','billing','catalog','naming','politics')),
    id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    body TEXT NOT NULL CHECK (CASE WHEN json_valid(body) THEN json_type(body) = 'object' ELSE 0 END),
    revision INTEGER NOT NULL CHECK (revision > 0),
    PRIMARY KEY (kind, id)
);
CREATE INDEX content_items_order ON content_items(kind, sort_order, id);
CREATE TABLE document_aliases (
    legacy_key TEXT PRIMARY KEY NOT NULL CHECK (length(legacy_key) > 0),
    target_kind TEXT NOT NULL DEFAULT 'document' CHECK (target_kind = 'document'),
    document_id TEXT NOT NULL,
    FOREIGN KEY (target_kind, document_id) REFERENCES content_items(kind, id)
);
CREATE TABLE state_keys (
    key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
    value INTEGER NOT NULL CHECK (value IN (0, 1)),
    revision INTEGER NOT NULL CHECK (revision > 0)
);
CREATE TABLE auth_sessions (
    token_hash BLOB PRIMARY KEY NOT NULL CHECK (typeof(token_hash) = 'blob' AND length(token_hash) = 32),
    expires_at INTEGER NOT NULL CHECK (expires_at > 0)
);
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
CREATE TABLE auth_challenge (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    challenge_id TEXT NOT NULL CHECK (length(challenge_id) > 0),
    code_hash BLOB NOT NULL CHECK (typeof(code_hash) = 'blob' AND length(code_hash) = 32),
    expires_at INTEGER NOT NULL CHECK (expires_at > 0),
    attempts INTEGER NOT NULL CHECK (attempts BETWEEN 0 AND 5)
);
CREATE TABLE auth_send_times (
    id INTEGER PRIMARY KEY,
    sent_at INTEGER NOT NULL CHECK (sent_at > 0)
);
CREATE INDEX auth_send_times_age ON auth_send_times(sent_at);
CREATE TABLE vault_versions (
    revision INTEGER PRIMARY KEY CHECK (revision > 0),
    envelope BLOB NOT NULL CHECK (
        typeof(envelope) = 'blob' AND length(envelope) >= 33 AND substr(envelope, 1, 5) = X'55564C5431'
    )
);
