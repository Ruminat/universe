CREATE TABLE change_log_scoped (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    entity TEXT NOT NULL CHECK (entity IN ('document','trip','event','medicine','billing','catalog','naming','politics','state','auth','vault')),
    entity_id TEXT NOT NULL CHECK (length(entity_id) BETWEEN 1 AND 200),
    operation TEXT NOT NULL CHECK (operation IN ('put','delete')),
    recorded_at INTEGER NOT NULL CHECK (recorded_at > 0),
    UNIQUE (user_id, revision)
);
INSERT INTO change_log_scoped
    SELECT revision, (SELECT id FROM users WHERE legacy_owner = 1), entity, entity_id, operation, recorded_at FROM change_log;
CREATE TABLE api_mutations_scoped (
    revision INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    before_value TEXT,
    after_value TEXT,
    restored_revision INTEGER,
    FOREIGN KEY (user_id, revision) REFERENCES change_log_scoped(user_id, revision),
    FOREIGN KEY (user_id, restored_revision) REFERENCES change_log_scoped(user_id, revision)
);
INSERT INTO api_mutations_scoped
    SELECT revision, (SELECT id FROM users WHERE legacy_owner = 1), actor, before_value, after_value, restored_revision FROM api_mutations;
DROP TABLE api_mutations;
DROP TABLE change_log;
ALTER TABLE change_log_scoped RENAME TO change_log;
ALTER TABLE api_mutations_scoped RENAME TO api_mutations;
CREATE INDEX change_log_entity ON change_log(user_id, entity, entity_id, revision);
CREATE INDEX change_log_kind_revision ON change_log(user_id, entity, revision);
CREATE TABLE api_requests_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    actor TEXT NOT NULL,
    request_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (user_id, actor, request_key)
);
INSERT INTO api_requests_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), actor, request_key, fingerprint, revision FROM api_requests;
DROP TABLE api_requests;
ALTER TABLE api_requests_scoped RENAME TO api_requests;
