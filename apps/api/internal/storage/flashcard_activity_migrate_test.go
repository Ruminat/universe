package storage

import (
	"database/sql"
	"testing"
)

func TestFlashcardActivityMigrationOnEmptyDatabase(t *testing.T) {
	t.Parallel()
	db := localDB(t)
	for range 2 {
		if err := Migrate(t.Context(), db, UniverseSchema); err != nil {
			t.Fatal(err)
		}
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_migrations WHERE version = 1", 1)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_zones", 0)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events", 0)
}

func TestFlashcardActivityMigrationPreservesDeletedDeckHistory(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	if err := migrate(ctx, db, UniverseSchema, migrations); err != nil {
		t.Fatal(err)
	}
	if err := transact(ctx, db, func(tx *sql.Tx) error {
		return migrateDirectory(ctx, tx, migrations, "migrations/flashcards", "flashcard_migrations")
	}); err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	var owner string
	if err := db.QueryRowContext(ctx, "SELECT id FROM users WHERE legacy_owner = 1").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO flashcards VALUES (42, ?, 'Words', 'window', 'finestra')", owner)
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcards WHERE id = 42 AND deck = 'Words'", 1)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events", 0)

	const initialTime = 1780300000000
	exec(`INSERT INTO flashcard_activity_zones (user_id, revision, starts_at, zone)
		VALUES (?, 1, ?, 'UTC'), (?, 2, ?, 'Europe/Moscow')`, owner, initialTime, owner, initialTime+1)
	const insertEvent = `INSERT INTO flashcard_activity_events
		(user_id, actor, request_key, card_id, kind, rating, accepted_revision, occurred_at, local_date, round, round_size)
		VALUES (?, 'user', 'answer-42', 42, 'new', 'again', 1, ?, '2026-06-01', ?, ?)`
	if _, err := db.ExecContext(ctx, insertEvent, owner, initialTime, nil, 1); err == nil {
		t.Fatal("accepted a round size without a round")
	}
	exec(insertEvent, owner, initialTime, "01fa092a-e73e-44a9-9f06-c1edd6b8d0cf", 1)
	if _, err := db.ExecContext(ctx, insertEvent, owner, initialTime, nil, nil); err == nil {
		t.Fatal("accepted a duplicate request key for the same owner and actor")
	}
	exec("DELETE FROM flashcards WHERE user_id = ? AND deck = 'Words'", owner)
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcards WHERE id = 42", 0)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_zones", 2)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events WHERE card_id = 42 AND accepted_revision = 1 AND round_size = 1 AND dated_by_sync = 0 AND undone = 0", 1)
}
