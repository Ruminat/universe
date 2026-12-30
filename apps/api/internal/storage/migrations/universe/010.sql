CREATE TABLE phrasebook_sequence AS SELECT seq FROM sqlite_sequence WHERE name='change_log';
CREATE TABLE saved_content_items AS SELECT * FROM content_items;
CREATE TABLE saved_document_aliases AS SELECT * FROM document_aliases;
CREATE TABLE saved_change_log AS SELECT * FROM change_log;
CREATE TABLE saved_api_mutations AS SELECT * FROM api_mutations;
DROP TABLE api_mutations;
DROP TABLE change_log;
DROP TABLE document_aliases;
DROP TABLE content_items;
CREATE TABLE content_items (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('document','trip','event','medicine','billing','catalog','naming','politics','phrasebook')),
    id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    body TEXT NOT NULL CHECK (CASE WHEN json_valid(body) THEN json_type(body) = 'object' ELSE 0 END),
    revision INTEGER NOT NULL CHECK (revision > 0),
    CHECK (kind <> 'phrasebook' OR (id = 'phrasebook' AND sort_order = 0)),
    PRIMARY KEY (user_id, kind, id)
);
INSERT INTO content_items SELECT * FROM saved_content_items;
DROP TABLE saved_content_items;
CREATE TABLE document_aliases (
    user_id TEXT NOT NULL REFERENCES users(id),
    legacy_key TEXT NOT NULL CHECK (length(legacy_key) > 0),
    target_kind TEXT NOT NULL DEFAULT 'document' CHECK (target_kind = 'document'),
    document_id TEXT NOT NULL,
    PRIMARY KEY (user_id, legacy_key),
    FOREIGN KEY (user_id, target_kind, document_id) REFERENCES content_items(user_id, kind, id)
);
INSERT INTO document_aliases SELECT * FROM saved_document_aliases;
DROP TABLE saved_document_aliases;
CREATE TABLE change_log (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    entity TEXT NOT NULL CHECK (entity IN ('document','trip','event','medicine','billing','catalog','naming','politics','phrasebook','state','auth','vault')),
    entity_id TEXT NOT NULL CHECK (length(entity_id) BETWEEN 1 AND 200),
    operation TEXT NOT NULL CHECK (operation IN ('put','delete')),
    recorded_at INTEGER NOT NULL CHECK (recorded_at > 0),
    UNIQUE (user_id, revision)
);
INSERT INTO change_log SELECT * FROM saved_change_log;
DROP TABLE saved_change_log;
CREATE TABLE api_mutations (
    revision INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    before_value TEXT,
    after_value TEXT,
    restored_revision INTEGER,
    FOREIGN KEY (user_id, revision) REFERENCES change_log(user_id, revision),
    FOREIGN KEY (user_id, restored_revision) REFERENCES change_log(user_id, revision)
);
INSERT INTO api_mutations SELECT * FROM saved_api_mutations;
DROP TABLE saved_api_mutations;
UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM phrasebook_sequence),0)) WHERE name='change_log';
DROP TABLE phrasebook_sequence;
CREATE TABLE phrasebook_preferences (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),
    language_id TEXT,
    revision INTEGER NOT NULL CHECK (revision > 0)
);
