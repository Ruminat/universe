DROP VIEW content_header_source;
CREATE VIEW content_header_source AS
    SELECT user_id,kind,id, CASE kind
        WHEN 'trip' THEN json_object('title',coalesce(body->>'$.title',''),'summary',coalesce(body->>'$.summary',''),
            'from',coalesce(body->>'$.from',''),'to',body->>'$.to',
            'color',body->>'$.color','icon',body->>'$.icon')
        WHEN 'catalog' THEN json_object('title',coalesce(body->>'$.title',''),'entries',json((
            SELECT json_group_array(json_object('id',e.value->>'$.id','title',e.value->>'$.title','summary',coalesce(e.value->>'$.summary','')))
            FROM json_each(body,'$.entries') e WHERE e.type='object')))
        END AS header,
        CASE WHEN kind='event' THEN body->>'$.tripId' END AS trip_id,
        CASE WHEN kind='event' THEN max(coalesce(body->>'$.item.date',''),coalesce(body->>'$.item.arrDate',''),
            CASE WHEN body->>'$.item.kind'='hotel' THEN coalesce(body->>'$.item.to','') ELSE '' END) END AS event_day
    FROM content_items WHERE kind IN ('trip','catalog','event');
DELETE FROM content_header_index;
INSERT INTO content_header_index SELECT * FROM content_header_source;
CREATE TRIGGER content_index_v5_compatible AFTER INSERT ON content_index_migrations WHEN NEW.version=5 BEGIN
    INSERT INTO content_index_compatibility VALUES (5,2,NEW.checksum);
END;
