CREATE TABLE auth_invites (
    email TEXT PRIMARY KEY NOT NULL CHECK (length(email) BETWEEN 1 AND 254),
    expires_at INTEGER NOT NULL
);
CREATE TABLE auth_email_challenges (
    email TEXT PRIMARY KEY NOT NULL CHECK (length(email) BETWEEN 1 AND 254),
    challenge_id TEXT NOT NULL UNIQUE,
    code_hash BLOB NOT NULL CHECK (typeof(code_hash) = 'blob' AND length(code_hash) = 32),
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);
CREATE INDEX auth_email_challenges_expiry ON auth_email_challenges(expires_at);
CREATE TABLE auth_email_sends (
    email TEXT NOT NULL,
    owner INTEGER NOT NULL CHECK (owner IN (0, 1)),
    sent_at INTEGER NOT NULL
);
CREATE INDEX auth_email_sends_by_email ON auth_email_sends(email, sent_at);
CREATE INDEX auth_email_sends_by_time ON auth_email_sends(sent_at);
