-- Timestamps are Unix milliseconds. Revision 1 starts tracking for the account.
CREATE TABLE flashcard_activity_zones (
    user_id TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    starts_at INTEGER NOT NULL CHECK (starts_at > 0),
    zone TEXT NOT NULL CHECK (zone <> '' AND zone <> 'Local'),
    PRIMARY KEY (user_id, revision)
);
CREATE INDEX flashcard_activity_zones_by_start ON flashcard_activity_zones(user_id, starts_at, revision);

-- Card deletion leaves the answer history available for reporting and undo.
CREATE TABLE flashcard_activity_events (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    actor TEXT NOT NULL,
    request_key TEXT NOT NULL,
    card_id INTEGER NOT NULL CHECK (card_id > 0),
    kind TEXT NOT NULL CHECK (kind IN ('review', 'new', 'practice')),
    rating TEXT NOT NULL CHECK (rating IN ('again', 'remember')),
    accepted_revision INTEGER NOT NULL CHECK (accepted_revision > 0),
    occurred_at INTEGER NOT NULL CHECK (occurred_at > 0),
    local_date TEXT NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    dated_by_sync INTEGER NOT NULL DEFAULT 0 CHECK (dated_by_sync IN (0, 1)),
    round TEXT CHECK (length(round) = 36),
    round_size INTEGER CHECK (round_size IS NULL OR (round_size > 0 AND round IS NOT NULL)),
    undone INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1)),
    UNIQUE (user_id, actor, request_key)
);
CREATE INDEX flashcard_activity_events_by_day ON flashcard_activity_events(user_id, local_date);
CREATE INDEX flashcard_activity_events_by_round ON flashcard_activity_events(user_id, round);
