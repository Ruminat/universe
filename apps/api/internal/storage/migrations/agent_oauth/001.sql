CREATE TABLE oauth_agent_refresh (
    agent_id TEXT NOT NULL PRIMARY KEY REFERENCES api_agents(id) ON DELETE CASCADE,
    current_hash BLOB NOT NULL CHECK (length(current_hash) = 32),
    previous_hash BLOB CHECK (length(previous_hash) = 32),
    rotated_at INTEGER NOT NULL DEFAULT 0
);
