-- A deleted ID must never identify another card in a stale browser or review.
CREATE TABLE flashcards_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    deck TEXT NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details)),
    image BLOB CHECK(image IS NULL OR (typeof(image) = 'blob' AND length(image) BETWEEN 1 AND 98304))
);
INSERT INTO flashcards_new SELECT id, user_id, deck, front, back, details, image FROM flashcards;

CREATE TABLE flashcard_progress_new (
    card_id INTEGER PRIMARY KEY REFERENCES flashcards_new(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    due_at INTEGER NOT NULL,
    interval_days INTEGER NOT NULL CHECK (interval_days >= 0),
    again INTEGER NOT NULL CHECK (again IN (0, 1)),
    recovering INTEGER NOT NULL DEFAULT 0 CHECK (recovering IN (0, 1))
);
INSERT INTO flashcard_progress_new SELECT card_id, revision, due_at, interval_days, again, recovering FROM flashcard_progress;

CREATE TABLE flashcard_undo_new (
    card_id INTEGER PRIMARY KEY REFERENCES flashcards_new(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    actor TEXT NOT NULL,
    review_key TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    interval_days INTEGER NOT NULL,
    again INTEGER NOT NULL,
    recovering INTEGER NOT NULL
);
INSERT INTO flashcard_undo_new SELECT card_id, revision, actor, review_key, due_at, interval_days, again, recovering FROM flashcard_undo;

DROP TABLE flashcard_progress;
DROP TABLE flashcard_undo;
DROP TABLE flashcards;
ALTER TABLE flashcards_new RENAME TO flashcards;
ALTER TABLE flashcard_progress_new RENAME TO flashcard_progress;
ALTER TABLE flashcard_undo_new RENAME TO flashcard_undo;
CREATE INDEX flashcards_by_user ON flashcards(user_id, id);
CREATE INDEX flashcards_by_deck ON flashcards(user_id, deck);
