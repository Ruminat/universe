CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 32),
    email TEXT UNIQUE CHECK (length(email) > 0),
    legacy_owner INTEGER UNIQUE CHECK (legacy_owner = 1),
    CHECK (email IS NOT NULL OR legacy_owner IS 1)
);
INSERT INTO users(id, legacy_owner) VALUES (lower(hex(randomblob(16))), 1);
CREATE TABLE content_items_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('document','trip','event','medicine','billing','catalog','naming','politics')),
    id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    body TEXT NOT NULL CHECK (CASE WHEN json_valid(body) THEN json_type(body) = 'object' ELSE 0 END),
    revision INTEGER NOT NULL CHECK (revision > 0),
    PRIMARY KEY (user_id, kind, id)
);
INSERT INTO content_items_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), kind, id, sort_order, body, revision FROM content_items;
CREATE TABLE document_aliases_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    legacy_key TEXT NOT NULL CHECK (length(legacy_key) > 0),
    target_kind TEXT NOT NULL DEFAULT 'document' CHECK (target_kind = 'document'),
    document_id TEXT NOT NULL,
    PRIMARY KEY (user_id, legacy_key),
    FOREIGN KEY (user_id, target_kind, document_id) REFERENCES content_items_scoped(user_id, kind, id)
);
INSERT INTO document_aliases_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), legacy_key, target_kind, document_id FROM document_aliases;
DROP TABLE document_aliases;
DROP TABLE content_items;
ALTER TABLE content_items_scoped RENAME TO content_items;
ALTER TABLE document_aliases_scoped RENAME TO document_aliases;
CREATE INDEX content_items_order ON content_items(user_id, kind, sort_order, id);
CREATE TABLE auth_sessions_scoped (
    token_hash BLOB PRIMARY KEY NOT NULL CHECK (typeof(token_hash) = 'blob' AND length(token_hash) = 32),
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at INTEGER NOT NULL CHECK (expires_at > 0),
    expires_nanos INTEGER NOT NULL DEFAULT 0 CHECK (expires_nanos BETWEEN 0 AND 999999999)
);
INSERT INTO auth_sessions_scoped
    SELECT token_hash, (SELECT id FROM users WHERE legacy_owner = 1), expires_at, expires_nanos FROM auth_sessions;
DROP TABLE auth_sessions;
ALTER TABLE auth_sessions_scoped RENAME TO auth_sessions;
CREATE INDEX auth_sessions_expiry ON auth_sessions(user_id, expires_at);
