CREATE TABLE flashcards (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    deck TEXT NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL
);
CREATE INDEX flashcards_by_user ON flashcards(user_id, id);
