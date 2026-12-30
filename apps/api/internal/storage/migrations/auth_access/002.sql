-- Older API releases identify active accounts by users.email alone. Keep the
-- original address reserved for reactivation and use a non-email marker there.
ALTER TABLE users ADD COLUMN revoked_email TEXT CHECK (
    revoked_email IS NULL OR (email = 'revoked:' || id AND login_allowed = 0 AND legacy_owner IS NULL)
);
UPDATE users SET revoked_email = email, email = 'revoked:' || id WHERE login_allowed = 0;
CREATE UNIQUE INDEX users_login_identity ON users(coalesce(revoked_email, email));
