CREATE TABLE state_keys_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
    value INTEGER NOT NULL CHECK (value IN (0, 1)),
    revision INTEGER NOT NULL CHECK (revision > 0),
    PRIMARY KEY (user_id, key)
);
INSERT INTO state_keys_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), key, value, revision FROM state_keys;
DROP TABLE state_keys;
ALTER TABLE state_keys_scoped RENAME TO state_keys;
CREATE TABLE vault_versions_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    envelope BLOB NOT NULL CHECK (
        typeof(envelope) = 'blob' AND length(envelope) >= 33 AND substr(envelope, 1, 5) = X'55564C5431'
    ),
    PRIMARY KEY (user_id, revision)
);
INSERT INTO vault_versions_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), revision, envelope FROM vault_versions;
DROP TABLE vault_versions;
ALTER TABLE vault_versions_scoped RENAME TO vault_versions;
CREATE TABLE import_sources_scoped (
    user_id TEXT NOT NULL REFERENCES users(id),
    path TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (user_id, path)
);
INSERT INTO import_sources_scoped
    SELECT (SELECT id FROM users WHERE legacy_owner = 1), path, data FROM import_sources;
DROP TABLE import_sources;
ALTER TABLE import_sources_scoped RENAME TO import_sources;
