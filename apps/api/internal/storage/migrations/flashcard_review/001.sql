ALTER TABLE flashcard_progress ADD COLUMN recovering INTEGER NOT NULL DEFAULT 0 CHECK (recovering IN (0, 1));

-- One previous schedule per card. The key identifies the winning rating,
-- even when two devices submitted different answers at the same revision.
CREATE TABLE flashcard_undo (
    card_id INTEGER PRIMARY KEY REFERENCES flashcards(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    actor TEXT NOT NULL,
    review_key TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    interval_days INTEGER NOT NULL,
    again INTEGER NOT NULL,
    recovering INTEGER NOT NULL
);
