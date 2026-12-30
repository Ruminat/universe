CREATE TABLE import_sources (
    path TEXT PRIMARY KEY NOT NULL,
    data BLOB NOT NULL
);
CREATE TABLE import_receipt (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    static_digest TEXT NOT NULL,
    snapshot_digest TEXT NOT NULL,
    last_revision INTEGER NOT NULL CHECK(last_revision >= 0)
);
ALTER TABLE auth_sessions ADD COLUMN expires_nanos INTEGER NOT NULL DEFAULT 0 CHECK(expires_nanos BETWEEN 0 AND 999999999);
ALTER TABLE auth_challenge ADD COLUMN expires_nanos INTEGER NOT NULL DEFAULT 0 CHECK(expires_nanos BETWEEN 0 AND 999999999);
ALTER TABLE auth_send_times ADD COLUMN sent_nanos INTEGER NOT NULL DEFAULT 0 CHECK(sent_nanos BETWEEN 0 AND 999999999);
