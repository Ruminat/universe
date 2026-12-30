ALTER TABLE private_cards ADD COLUMN separate_pin INTEGER NOT NULL DEFAULT 0 CHECK (separate_pin IN (0, 1));
ALTER TABLE vault_versions ADD COLUMN separate_key INTEGER NOT NULL DEFAULT 0 CHECK (separate_key IN (0, 1));
ALTER TABLE vault_versions ADD COLUMN separate_pin INTEGER NOT NULL DEFAULT 0 CHECK (separate_pin IN (0, 1));
ALTER TABLE vault_versions ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));

UPDATE vault_versions SET active=0
WHERE revision=(SELECT max(latest.revision) FROM vault_versions latest WHERE latest.user_id=vault_versions.user_id)
    AND 'delete'=(SELECT operation FROM change_log WHERE user_id=vault_versions.user_id
        AND entity='vault' AND entity_id='singleton' ORDER BY revision DESC LIMIT 1);

CREATE TABLE deleted_private_cards (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);
