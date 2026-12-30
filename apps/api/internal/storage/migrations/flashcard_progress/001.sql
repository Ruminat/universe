CREATE TABLE flashcard_progress (
    card_id INTEGER PRIMARY KEY REFERENCES flashcards(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    due_at INTEGER NOT NULL,
    interval_days INTEGER NOT NULL CHECK (interval_days >= 0),
    again INTEGER NOT NULL CHECK (again IN (0, 1))
);

-- The rowid is the card ID, so counts and due checks can skip the image data.
CREATE INDEX flashcards_by_deck ON flashcards(user_id, deck);
