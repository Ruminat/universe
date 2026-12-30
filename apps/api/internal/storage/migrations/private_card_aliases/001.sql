CREATE TABLE private_card_aliases (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL CHECK (length(card_id) = 32)
);

-- The transfer recorded the old fold deletion and its new key consecutively.
-- Keep the alias even if the migrated card has since been deleted.
INSERT INTO private_card_aliases(user_id, card_id)
SELECT previous.user_id, next.entity_id
FROM change_log previous
JOIN api_mutations removed ON removed.user_id=previous.user_id AND removed.revision=previous.revision
JOIN change_log next ON next.user_id=previous.user_id AND next.revision=previous.revision+1
JOIN api_mutations added ON added.user_id=next.user_id AND added.revision=next.revision
WHERE previous.entity='state' AND previous.entity_id='secrets' AND previous.operation='delete'
AND next.entity='state' AND next.operation='put' AND length(next.entity_id)=32
AND removed.actor='vault-migration' AND added.actor='vault-migration'
AND added.after_value=removed.before_value;
