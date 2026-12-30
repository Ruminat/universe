CREATE TABLE operations_scoped (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
    user_id TEXT NOT NULL CHECK (length(user_id) IN (0, 32)),
    principal_id TEXT NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 100),
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
    request_hash BLOB NOT NULL CHECK (typeof(request_hash) = 'blob' AND length(request_hash) = 32),
    status TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed')),
    created_at INTEGER NOT NULL CHECK (created_at > 0),
    result_revision INTEGER CHECK (result_revision > 0),
    UNIQUE (user_id, principal_id, scope, idempotency_key),
    UNIQUE (user_id, id)
);
INSERT INTO operations_scoped
    SELECT id, '', principal_id, scope, idempotency_key, request_hash, status, created_at, result_revision FROM operations;
CREATE TABLE operation_steps_scoped (
    operation_id TEXT NOT NULL REFERENCES operations_scoped(id),
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 100),
    status TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed')),
    external_ref TEXT CHECK (length(external_ref) BETWEEN 1 AND 200),
    updated_at INTEGER NOT NULL CHECK (updated_at > 0),
    PRIMARY KEY (operation_id, ordinal)
);
INSERT INTO operation_steps_scoped
    SELECT operation_id, ordinal, kind, status, external_ref, updated_at FROM operation_steps;
CREATE TABLE audit_log_scoped (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL CHECK (length(user_id) IN (0, 32)),
    operation_id TEXT,
    principal_id TEXT NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 100),
    outcome TEXT NOT NULL CHECK (outcome IN ('allowed','denied','succeeded','failed')),
    recorded_at INTEGER NOT NULL CHECK (recorded_at > 0),
    FOREIGN KEY (user_id, operation_id) REFERENCES operations_scoped(user_id, id)
);
INSERT INTO audit_log_scoped
    SELECT id, '', operation_id, principal_id, scope, outcome, recorded_at FROM audit_log;
DROP TABLE operation_steps;
DROP TABLE audit_log;
DROP TABLE operations;
ALTER TABLE operations_scoped RENAME TO operations;
ALTER TABLE operation_steps_scoped RENAME TO operation_steps;
ALTER TABLE audit_log_scoped RENAME TO audit_log;
CREATE INDEX audit_log_by_operation ON audit_log(operation_id, id);
