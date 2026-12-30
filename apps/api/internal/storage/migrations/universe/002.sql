CREATE TABLE change_log (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL CHECK (entity IN ('document','trip','event','medicine','billing','catalog','naming','politics','state','auth','vault')),
    entity_id TEXT NOT NULL CHECK (length(entity_id) BETWEEN 1 AND 200),
    operation TEXT NOT NULL CHECK (operation IN ('put','delete')),
    recorded_at INTEGER NOT NULL CHECK (recorded_at > 0)
);
CREATE INDEX change_log_entity ON change_log(entity, entity_id, revision);
