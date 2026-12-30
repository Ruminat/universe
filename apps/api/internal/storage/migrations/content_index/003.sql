CREATE TABLE content_index_compatibility (
    version INTEGER PRIMARY KEY,
    minimum_version INTEGER NOT NULL CHECK (minimum_version BETWEEN 1 AND version),
    checksum TEXT NOT NULL
);
CREATE TRIGGER content_index_v3_compatible AFTER INSERT ON content_index_migrations WHEN NEW.version = 3 BEGIN
    INSERT INTO content_index_compatibility VALUES (3, 2, NEW.checksum);
END;

CREATE TRIGGER content_card_before_insert BEFORE INSERT ON content_card_index BEGIN
    -- REPLACE can silently evict the old row when recursive_triggers is off.
    -- An explicit DELETE runs the summary and invalid-catalog removal triggers.
    DELETE FROM content_card_index WHERE user_id=NEW.user_id AND kind=NEW.kind AND id=NEW.id;
END;

CREATE VIEW malformed_catalog_groups AS
    SELECT user_id, id FROM content_items
    WHERE kind='catalog' AND (
        json_type(body,'$.entries') IS NOT 'array'
        OR coalesce(json_type(body,'$.title'),'text') != 'text'
        OR EXISTS (
            SELECT 1 FROM json_each(body,'$.entries') e
            WHERE CASE WHEN e.type != 'object' THEN 1 ELSE
                json_type(e.value,'$.id') IS NOT 'text' OR length(trim(e.value->>'$.id',char(9,10,13,32)))=0
                OR json_type(e.value,'$.title') IS NOT 'text' OR length(trim(e.value->>'$.title',char(9,10,13,32)))=0
                OR coalesce(json_type(e.value,'$.summary'),'text') != 'text'
                OR coalesce(json_type(e.value,'$.note'),'text') != 'text'
                OR coalesce(json_type(e.value,'$.specs'),'array') != 'array'
                OR EXISTS (SELECT 1 FROM json_each(e.value,'$.specs') s WHERE
                    CASE WHEN s.type != 'object' THEN 1 ELSE
                        json_type(s.value,'$.label') IS NOT 'text' OR json_type(s.value,'$.value') IS NOT 'text' END)
                OR (json_type(e.value,'$.source') != 'null' AND
                    (json_type(e.value,'$.source.label') IS NOT 'text' OR json_type(e.value,'$.source.url') IS NOT 'text'))
            END)
        OR EXISTS (SELECT 1 FROM json_each(body,'$.entries') e WHERE e.type='object'
            GROUP BY e.value->>'$.id' HAVING count(*)>1)
    );
CREATE TABLE content_invalid_catalog (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);
INSERT INTO content_invalid_catalog SELECT user_id,id FROM malformed_catalog_groups;
CREATE TRIGGER content_catalog_check AFTER INSERT ON content_card_index WHEN NEW.kind='catalog' BEGIN
    INSERT INTO content_invalid_catalog SELECT user_id,id FROM malformed_catalog_groups WHERE user_id=NEW.user_id AND id=NEW.id;
END;
CREATE TRIGGER content_catalog_remove AFTER DELETE ON content_card_index WHEN OLD.kind='catalog' BEGIN
    DELETE FROM content_invalid_catalog WHERE user_id=OLD.user_id AND id=OLD.id;
END;

CREATE VIEW content_index_discrepancies AS
    WITH expected_items AS (SELECT user_id,kind,id,sort_order,cards FROM content_card_layout),
    actual_items AS (SELECT user_id,kind,id,sort_order,cards FROM content_card_index),
    missing_items AS (SELECT * FROM expected_items EXCEPT SELECT * FROM actual_items),
    extra_items AS (SELECT * FROM actual_items EXCEPT SELECT * FROM expected_items),
    expected_counts AS (
        SELECT user_id,kind,count(*),CASE WHEN kind='document' THEN 1 ELSE sum(cards) END
        FROM expected_items GROUP BY user_id,kind
    ), actual_counts AS (
        SELECT user_id,kind,item_count,card_count FROM content_kind_summary WHERE item_count!=0 OR card_count!=0
    ), missing_counts AS (SELECT * FROM expected_counts EXCEPT SELECT * FROM actual_counts),
    extra_counts AS (SELECT * FROM actual_counts EXCEPT SELECT * FROM expected_counts),
    missing_flags AS (SELECT * FROM malformed_catalog_groups EXCEPT SELECT * FROM content_invalid_catalog),
    extra_flags AS (SELECT * FROM content_invalid_catalog EXCEPT SELECT * FROM malformed_catalog_groups)
    SELECT user_id,kind FROM missing_items UNION SELECT user_id,kind FROM extra_items
    UNION SELECT user_id,kind FROM missing_counts UNION SELECT user_id,kind FROM extra_counts
    UNION SELECT user_id,'catalog' FROM missing_flags UNION SELECT user_id,'catalog' FROM extra_flags
    UNION SELECT user_id,kind FROM content_card_index WHERE length(version)!=32 OR version GLOB '*[^0-9a-f]*'
    UNION SELECT user_id,kind FROM content_kind_summary WHERE updated_at<=0 OR length(version)!=32 OR version GLOB '*[^0-9a-f]*';

CREATE TABLE content_index_repair AS SELECT * FROM content_index_discrepancies;
DELETE FROM content_kind_summary WHERE (user_id,kind) IN (SELECT * FROM content_index_repair);
DELETE FROM content_card_index WHERE (user_id,kind) IN (SELECT * FROM content_index_repair);
DELETE FROM content_invalid_catalog WHERE (user_id,'catalog') IN (SELECT * FROM content_index_repair);
INSERT INTO content_card_index
    SELECT user_id,kind,id,sort_order,lower(hex(randomblob(16))),cards FROM content_card_layout
    WHERE (user_id,kind) IN (SELECT * FROM content_index_repair);
DROP TABLE content_index_repair;

UPDATE content_kind_summary AS s SET version=lower(hex(randomblob(16)))
WHERE kind='catalog' AND EXISTS (SELECT 1 FROM content_invalid_catalog WHERE user_id=s.user_id)
    AND NOT EXISTS (SELECT 1 FROM content_items INDEXED BY content_catalog_invalid
        WHERE user_id=s.user_id AND kind='catalog' AND json_type(body,'$.entries') IS NOT 'array');

UPDATE content_kind_summary AS s SET updated_at=coalesce((
    SELECT c.recorded_at FROM change_log c WHERE c.user_id=s.user_id AND c.entity=s.kind ORDER BY revision DESC LIMIT 1
), s.updated_at)
WHERE NOT EXISTS (
    SELECT 1 FROM content_items i WHERE i.user_id=s.user_id AND i.kind=s.kind AND NOT EXISTS (
        SELECT 1 FROM change_log c WHERE c.user_id=i.user_id AND c.revision=i.revision AND c.entity=i.kind AND c.entity_id=i.id
    )
);
