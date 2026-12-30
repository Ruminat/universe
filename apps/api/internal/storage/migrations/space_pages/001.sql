CREATE TABLE space_sections (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX space_sections_order_idx ON space_sections(user_id, sort_order, id);

CREATE TABLE space_pages (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    section_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, section_id) REFERENCES space_sections(user_id, id)
);

CREATE INDEX space_pages_order_idx ON space_pages(user_id, section_id, sort_order, id);
