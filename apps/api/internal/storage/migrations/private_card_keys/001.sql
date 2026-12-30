ALTER TABLE private_cards ADD COLUMN separate_key INTEGER NOT NULL DEFAULT 0 CHECK (separate_key IN (0, 1));
