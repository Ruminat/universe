CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_id TEXT REFERENCES operations(id),
    principal_id TEXT NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 100),
    outcome TEXT NOT NULL CHECK (outcome IN ('allowed','denied','succeeded','failed')),
    recorded_at INTEGER NOT NULL CHECK (recorded_at > 0)
);
CREATE INDEX audit_log_by_operation ON audit_log(operation_id, id);
