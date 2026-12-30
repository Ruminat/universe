CREATE TABLE mcp_credentials (
    principal_id TEXT PRIMARY KEY NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
    token_hash BLOB UNIQUE NOT NULL CHECK (typeof(token_hash) = 'blob' AND length(token_hash) = 32),
    expires_at INTEGER NOT NULL CHECK (expires_at > 0),
    revoked_at INTEGER
);
ALTER TABLE operations ADD COLUMN result_revision INTEGER CHECK (result_revision > 0);
