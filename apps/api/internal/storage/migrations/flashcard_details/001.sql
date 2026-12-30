ALTER TABLE flashcards ADD COLUMN details TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details));
ALTER TABLE flashcards ADD COLUMN image BLOB CHECK(image IS NULL OR (typeof(image) = 'blob' AND length(image) BETWEEN 1 AND 98304));
