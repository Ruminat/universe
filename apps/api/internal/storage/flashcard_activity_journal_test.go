package storage

import (
	"errors"
	"testing"
	"time"
)

func TestFlashcardActivityRecordsAnswerDateAndKeepsReplay(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	start := time.Date(2026, 6, 1, 21, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "Europe/Berlin", start); err != nil {
		t.Fatal(err)
	}
	received := start.Add(6 * time.Hour)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 1, "UTC", received.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	draft := FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}}
	id, err := store.CreateFlashcard(ctx, owner, draft)
	if err != nil {
		t.Fatal(err)
	}
	legacyID, err := store.CreateFlashcard(ctx, owner, draft)
	if err != nil {
		t.Fatal(err)
	}
	owner.Key = "before-tracking"
	activity := FlashcardActivityReview{ReceivedAt: received, SentAt: received, AnsweredAt: start.Add(-time.Millisecond)}
	if rev, err := store.ReviewFlashcardWithActivity(ctx, owner, legacyID, 0, "again", received, activity); err != nil || rev != 1 {
		t.Fatalf("answer before tracking: revision %d, %v", rev, err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events", 0)

	owner.Key = "answer"
	activity.AnsweredAt = start.Add(90 * time.Minute)
	if rev, err := store.ReviewFlashcardWithActivity(ctx, owner, id, 0, "again", received, activity); err != nil || rev != 1 {
		t.Fatalf("credited answer: revision %d, %v", rev, err)
	}
	if rev, err := store.ReviewFlashcard(ctx, owner, id, 0, "again", received.Add(time.Hour)); err != nil || rev != 1 {
		t.Fatalf("replayed original review: revision %d, %v", rev, err)
	}
	tableCount(t, db, `SELECT count(*) FROM flashcard_activity_events
		WHERE kind = 'new' AND rating = 'again' AND local_date = '2026-06-02' AND dated_by_sync = 0`, 1)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events", 1)

	owner.Key = "conflict"
	if _, err := store.ReviewFlashcard(ctx, owner, id, 0, "again", received); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale review: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events", 1)
	owner.Key = "old-undo"
	if rev, err := store.UndoFlashcardReview(ctx, owner, id, 1, "answer"); err != nil || rev != 2 {
		t.Fatalf("legacy undo: revision %d, %v", rev, err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events WHERE undone = 1", 1)
}

func TestFlashcardActivityUndoDeletedCard(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	now := time.Date(2026, 6, 1, 21, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", now); err != nil {
		t.Fatal(err)
	}
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	owner.Key = "answer"
	if rev, err := store.ReviewFlashcard(ctx, owner, id, 0, "remember", now); err != nil || rev != 1 {
		t.Fatalf("initial review: revision %d, %v", rev, err)
	}
	if err := store.DeleteFlashcard(ctx, owner.UserID, id); err != nil {
		t.Fatal(err)
	}
	for _, attempt := range []struct {
		key       string
		expected  int64
		extended  bool
		wantSaved bool
	}{
		{"legacy", 1, false, false},
		{"wrong-revision", 2, true, false},
		{"undo", 1, true, true},
		{"undo", 1, true, true},
		{"new-key", 1, true, false},
	} {
		owner.Key = attempt.key
		_, deleted, err := store.UndoFlashcardReviewWithActivity(ctx, owner, id, attempt.expected, "answer", attempt.extended)
		if attempt.wantSaved && (!deleted || err != nil) || !attempt.wantSaved && (deleted || !errors.Is(err, ErrMissing)) {
			t.Fatalf("%s: activity-only=%v, error=%v", attempt.key, deleted, err)
		}
	}
	owner.Key = "answer"
	if rev, err := store.ReviewFlashcard(ctx, owner, id, 0, "remember", now); err != nil || rev != 1 {
		t.Fatalf("original review replay: revision %d, %v", rev, err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events WHERE dated_by_sync = 1 AND undone = 1", 1)
}

func TestFlashcardActivityFailureRollsBackReview(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	now := time.Date(2026, 6, 1, 21, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", now); err != nil {
		t.Fatal(err)
	}
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_activity BEFORE INSERT ON flashcard_activity_events
		BEGIN SELECT RAISE(ABORT, 'activity write failed'); END`); err != nil {
		t.Fatal(err)
	}
	owner.Key = "answer"
	if _, err := store.ReviewFlashcard(ctx, owner, id, 0, "again", now); err == nil {
		t.Fatal("expected the journal failure")
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_progress", 0)
	tableCount(t, db, "SELECT count(*) FROM flashcard_undo", 0)
	tableCount(t, db, "SELECT count(*) FROM api_requests WHERE request_key = 'answer'", 0)
}

func TestFlashcardPracticePreservesScheduleAndPlanUndo(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	now := time.Date(2026, 6, 1, 21, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", now); err != nil {
		t.Fatal(err)
	}
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	owner.Key = "practice"
	activity := FlashcardActivityReview{ReceivedAt: now}
	if _, err := store.RecordFlashcardPractice(ctx, owner, id, "again", activity); !errors.Is(err, ErrMissing) {
		t.Fatalf("practice for new card: %v", err)
	}
	owner.Key = "plan"
	if rev, err := store.ReviewFlashcard(ctx, owner, id, 0, "remember", now); err != nil || rev != 1 {
		t.Fatalf("initial review: revision %d, %v", rev, err)
	}
	foreign := Request{UserID: "9579550408db4fec8ee22cad11c35d5a", Actor: "user", Key: "practice"}
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, email) VALUES (?, 'another@example.test')`, foreign.UserID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RecordFlashcardPractice(ctx, foreign, id, "again", activity); !errors.Is(err, ErrMissing) {
		t.Fatalf("practice for foreign card: %v", err)
	}
	const schedule = `SELECT json_array(p.card_id, p.revision, p.due_at, p.interval_days, p.again, p.recovering,
		u.revision, u.actor, u.review_key, u.due_at, u.interval_days, u.again, u.recovering)
		FROM flashcard_progress p JOIN flashcard_undo u USING (card_id)`
	readSchedule := func() string {
		t.Helper()
		var value string
		if err := db.QueryRowContext(ctx, schedule).Scan(&value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	before := readSchedule()
	owner.Key = "practice"
	if rev, err := store.RecordFlashcardPractice(ctx, owner, id, "again", activity); err != nil || rev != 1 {
		t.Fatalf("practice: revision %d, %v", rev, err)
	}
	if after := readSchedule(); before != after {
		t.Fatalf("practice changed schedule from %s to %s", before, after)
	}
	owner.Key = "practice-undo"
	if _, _, err := store.UndoFlashcardPractice(ctx, owner, id, "plan"); !errors.Is(err, ErrMissing) {
		t.Fatalf("practice undo accepted plan review: %v", err)
	}
	if rev, deleted, err := store.UndoFlashcardPractice(ctx, owner, id, "practice"); err != nil || deleted || rev != 1 {
		t.Fatalf("practice undo: revision %d, deleted %v, %v", rev, deleted, err)
	}
	if after := readSchedule(); before != after {
		t.Fatalf("practice undo changed schedule from %s to %s", before, after)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events WHERE kind = 'practice' AND undone = 1", 1)
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_events WHERE kind = 'new' AND undone = 0", 1)

	owner.Key = "later-practice"
	if _, err := store.RecordFlashcardPractice(ctx, owner, id, "remember", activity); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteFlashcard(ctx, owner.UserID, id); err != nil {
		t.Fatal(err)
	}
	owner.Key = "deleted-practice-undo"
	for range 2 {
		if _, deleted, err := store.UndoFlashcardPractice(ctx, owner, id, "later-practice"); err != nil || !deleted {
			t.Fatalf("deleted practice undo: deleted %v, %v", deleted, err)
		}
	}
}
