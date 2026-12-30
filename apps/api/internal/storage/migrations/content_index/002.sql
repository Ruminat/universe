CREATE INDEX content_catalog_invalid ON content_items(user_id)
    WHERE kind = 'catalog' AND json_type(body, '$.entries') IS NOT 'array';
