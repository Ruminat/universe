CREATE TABLE grants (
    principal_id TEXT NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 100),
    granted_at INTEGER NOT NULL CHECK (granted_at > 0),
    revoked_at INTEGER CHECK (revoked_at >= granted_at),
    PRIMARY KEY (principal_id, scope)
);
CREATE TABLE operations (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
    principal_id TEXT NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 100),
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
    request_hash BLOB NOT NULL CHECK (typeof(request_hash) = 'blob' AND length(request_hash) = 32),
    status TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed')),
    created_at INTEGER NOT NULL CHECK (created_at > 0),
    UNIQUE (principal_id, scope, idempotency_key),
    FOREIGN KEY (principal_id, scope) REFERENCES grants(principal_id, scope)
);
CREATE TABLE operation_steps (
    operation_id TEXT NOT NULL REFERENCES operations(id),
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 100),
    status TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed')),
    external_ref TEXT CHECK (length(external_ref) BETWEEN 1 AND 200),
    updated_at INTEGER NOT NULL CHECK (updated_at > 0),
    PRIMARY KEY (operation_id, ordinal)
);
