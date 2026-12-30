CREATE VIEW content_header_source AS
    SELECT user_id,kind,id, CASE kind
        WHEN 'trip' THEN json_object('title',coalesce(body->>'$.title',''),'summary',coalesce(body->>'$.summary',''),
            'from',coalesce(body->>'$.from',''),'to',body->>'$.to')
        WHEN 'catalog' THEN json_object('title',coalesce(body->>'$.title',''),'entries',json((
            SELECT json_group_array(json_object('id',e.value->>'$.id','title',e.value->>'$.title','summary',coalesce(e.value->>'$.summary','')))
            FROM json_each(body,'$.entries') e WHERE e.type='object')))
        END AS header,
        CASE WHEN kind='event' THEN body->>'$.tripId' END AS trip_id,
        CASE WHEN kind='event' THEN max(coalesce(body->>'$.item.date',''),coalesce(body->>'$.item.arrDate',''),
            CASE WHEN body->>'$.item.kind'='hotel' THEN coalesce(body->>'$.item.to','') ELSE '' END) END AS event_day
    FROM content_items WHERE kind IN ('trip','catalog','event');
CREATE TABLE content_header_index (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    header TEXT,
    trip_id TEXT,
    event_day TEXT,
    PRIMARY KEY (user_id,kind,id)
);
CREATE INDEX content_header_trip_days ON content_header_index(user_id,trip_id,event_day) WHERE kind='event';
INSERT INTO content_header_index SELECT * FROM content_header_source;
CREATE TRIGGER content_header_add AFTER INSERT ON content_card_index WHEN NEW.kind IN ('trip','catalog','event') BEGIN
    INSERT INTO content_header_index SELECT * FROM content_header_source
        WHERE user_id=NEW.user_id AND kind=NEW.kind AND id=NEW.id;
END;
CREATE TRIGGER content_header_remove AFTER DELETE ON content_card_index WHEN OLD.kind IN ('trip','catalog','event') BEGIN
    DELETE FROM content_header_index WHERE user_id=OLD.user_id AND kind=OLD.kind AND id=OLD.id;
END;
CREATE VIEW content_header_discrepancies AS
    WITH missing AS (SELECT * FROM content_header_source EXCEPT SELECT * FROM content_header_index),
    extra AS (SELECT * FROM content_header_index EXCEPT SELECT * FROM content_header_source)
    SELECT user_id,kind FROM missing UNION SELECT user_id,kind FROM extra;
CREATE VIEW content_all_index_discrepancies AS
    SELECT * FROM content_index_discrepancies UNION ALL SELECT * FROM content_header_discrepancies;
CREATE TRIGGER content_index_v4_compatible AFTER INSERT ON content_index_migrations WHEN NEW.version=4 BEGIN
    INSERT INTO content_index_compatibility VALUES (4,2,NEW.checksum);
END;
