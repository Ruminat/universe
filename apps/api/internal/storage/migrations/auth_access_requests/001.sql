CREATE TABLE auth_access_requests (
  email TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('email', 'google'))
);

CREATE INDEX auth_access_requests_requested_idx
  ON auth_access_requests (requested_at DESC, email ASC);
