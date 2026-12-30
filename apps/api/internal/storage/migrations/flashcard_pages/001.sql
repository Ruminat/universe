CREATE TABLE flashcard_pages (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    created_at INTEGER NOT NULL
);
