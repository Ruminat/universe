CREATE TABLE private_cards (
    position INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('pin', 'device', 'markdown')),
    fingerprint TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    envelope BLOB NOT NULL,
    previous BLOB,
    UNIQUE(user_id, id)
);
