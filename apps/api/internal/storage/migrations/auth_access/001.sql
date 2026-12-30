ALTER TABLE users ADD COLUMN login_allowed INTEGER NOT NULL DEFAULT 1 CHECK (login_allowed IN (0, 1));
