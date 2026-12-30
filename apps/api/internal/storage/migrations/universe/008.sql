CREATE TABLE api_agents_scoped (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    audience TEXT NOT NULL CHECK(audience IN ('api','mcp')),
    token_hash BLOB NOT NULL UNIQUE CHECK(length(token_hash) = 32),
    scopes TEXT NOT NULL CHECK(json_valid(scopes)),
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    grant_key TEXT NOT NULL,
    grant_fingerprint TEXT NOT NULL,
    UNIQUE(user_id, audience, grant_key)
);
INSERT INTO api_agents_scoped
    SELECT id, (SELECT id FROM users WHERE legacy_owner = 1), 'api', token_hash,
           scopes, expires_at, revoked_at, grant_key, grant_fingerprint FROM api_agents;
CREATE TABLE api_agent_audit_scoped (
    id INTEGER PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES api_agents_scoped(id),
    action TEXT NOT NULL,
    recorded_at INTEGER NOT NULL
);
INSERT INTO api_agent_audit_scoped SELECT id, agent_id, action, recorded_at FROM api_agent_audit;
DROP TABLE api_agent_audit;
DROP TABLE api_agents;
ALTER TABLE api_agents_scoped RENAME TO api_agents;
ALTER TABLE api_agent_audit_scoped RENAME TO api_agent_audit;
