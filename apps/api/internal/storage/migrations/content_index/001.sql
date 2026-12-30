CREATE TABLE content_card_index (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    version TEXT NOT NULL,
    cards INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX content_card_index_order ON content_card_index(user_id, kind, sort_order, id);
CREATE TABLE content_kind_summary (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    item_count INTEGER NOT NULL CHECK (item_count >= 0),
    card_count INTEGER NOT NULL CHECK (card_count >= 0),
    version TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind)
);
CREATE VIEW content_card_layout AS
    SELECT user_id, kind, id, sort_order,
        CASE
            WHEN kind = 'catalog' THEN coalesce(json_array_length(body, '$.entries'), 0)
            WHEN kind = 'medicine' AND json_type(body, '$.kidney') IS NOT NULL THEN 10
            WHEN kind = 'event' THEN 0
            ELSE 1
        END AS cards
    FROM content_items;
CREATE TRIGGER content_summary_add AFTER INSERT ON content_card_index BEGIN
    INSERT INTO content_kind_summary (user_id, kind, item_count, card_count, version, updated_at)
        VALUES (NEW.user_id, NEW.kind, 1, NEW.cards, lower(hex(randomblob(16))), unixepoch())
        ON CONFLICT(user_id, kind) DO UPDATE SET item_count = item_count + 1,
            card_count = CASE WHEN NEW.kind = 'document' THEN 1 ELSE card_count + NEW.cards END,
            version = excluded.version, updated_at = excluded.updated_at;
END;
CREATE TRIGGER content_summary_remove AFTER DELETE ON content_card_index BEGIN
    UPDATE content_kind_summary SET item_count = item_count - 1,
        card_count = CASE WHEN OLD.kind = 'document' THEN min(item_count - 1, 1) ELSE card_count - OLD.cards END,
        version = lower(hex(randomblob(16))), updated_at = unixepoch()
        WHERE user_id = OLD.user_id AND kind = OLD.kind;
END;
CREATE TRIGGER content_card_add AFTER INSERT ON content_items BEGIN
    INSERT INTO content_card_index
        SELECT user_id, kind, id, sort_order, lower(hex(randomblob(16))), cards
        FROM content_card_layout WHERE user_id = NEW.user_id AND kind = NEW.kind AND id = NEW.id;
END;
CREATE TRIGGER content_card_remove AFTER DELETE ON content_items BEGIN
    DELETE FROM content_card_index WHERE user_id = OLD.user_id AND kind = OLD.kind AND id = OLD.id;
END;
CREATE TRIGGER content_card_change AFTER UPDATE ON content_items
WHEN OLD.user_id IS NOT NEW.user_id OR OLD.kind IS NOT NEW.kind OR OLD.id IS NOT NEW.id
    OR OLD.sort_order IS NOT NEW.sort_order OR OLD.body IS NOT NEW.body BEGIN
    DELETE FROM content_card_index WHERE user_id = OLD.user_id AND kind = OLD.kind AND id = OLD.id;
    INSERT INTO content_card_index
        SELECT user_id, kind, id, sort_order, lower(hex(randomblob(16))), cards
        FROM content_card_layout WHERE user_id = NEW.user_id AND kind = NEW.kind AND id = NEW.id;
END;
INSERT INTO content_card_index
    SELECT user_id, kind, id, sort_order, lower(hex(randomblob(16))), cards FROM content_card_layout;
