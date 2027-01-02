package storage

import (
	"errors"
	"testing"
	"time"
)

func TestFlashcardActivityZoneKeepsHistoryAndChecksRevision(t *testing.T) {
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	ctx := t.Context()
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	owner.Key, owner.Fingerprint = "activity:first-zone", "utc"
	if got, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", now); err != nil || got != 1 {
		t.Fatalf("start: revision %d, error %v", got, err)
	}
	switchTime := now.Add(time.Hour)
	changed := owner
	changed.Key, changed.Fingerprint = "activity:change-zone", "berlin"
	if got, err := store.SetFlashcardActivityZone(ctx, changed, 1, "Europe/Berlin", switchTime); err != nil || got != 2 {
		t.Fatalf("change: revision %d, error %v", got, err)
	}
	if got, err := store.SetFlashcardActivityZone(ctx, changed, 1, "Europe/Berlin", switchTime.Add(time.Hour)); err != nil || got != 2 {
		t.Fatalf("replay: revision %d, error %v", got, err)
	}

	stale := owner
	stale.Key, stale.Fingerprint = "activity:stale-zone", "london"
	var conflict *VersionConflict
	if _, err := store.SetFlashcardActivityZone(ctx, stale, 1, "Europe/London", switchTime); !errors.As(err, &conflict) || conflict.Revision != 2 {
		t.Fatalf("stale revision: %v", err)
	}
	var mismatch *FlashcardActivityZoneDateMismatch
	if _, err := store.SetFlashcardActivityZone(ctx, stale, 2, "Pacific/Kiritimati", switchTime); !errors.As(err, &mismatch) ||
		mismatch.CurrentDate != "2026-06-01" || mismatch.RequestedDate != "2026-06-02" ||
		mismatch.NextAllowedAt == nil || mismatch.NextAllowedAt.Format(time.RFC3339) != "2026-06-01T22:00:00Z" {
		t.Fatalf("different calendar dates: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM flashcard_activity_zones", 2)
	var zone string
	var start int64
	if err := db.QueryRowContext(ctx, `SELECT zone, starts_at FROM flashcard_activity_zones
		WHERE user_id = ? AND starts_at <= ? ORDER BY starts_at DESC, revision DESC LIMIT 1`,
		owner.UserID, switchTime.Add(-time.Millisecond).UnixMilli()).Scan(&zone, &start); err != nil || zone != "UTC" || start != now.UnixMilli() {
		t.Fatalf("historical zone: %q at %d, error %v", zone, start, err)
	}
}

func TestFlashcardActivityZoneDateMismatchWithoutOverlap(t *testing.T) {
	current, err := flashcardActivityLocation("Pacific/Pago_Pago")
	if err != nil {
		t.Fatal(err)
	}
	requested, err := flashcardActivityLocation("Pacific/Kiritimati")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	mismatch := flashcardActivityZoneDateMismatch(now, current, requested)
	if mismatch == nil || mismatch.NextAllowedAt != nil {
		t.Fatalf("expected no overlap, got %+v", mismatch)
	}
}

func TestFlashcardActivityZoneConcurrentStart(t *testing.T) {
	store := NewUniverse(schemaDB(t, UniverseSchema))
	owner := testOwner(t, store)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	results := make(chan error, 2)
	for _, zone := range []string{"UTC", "Europe/Berlin"} {
		go func() {
			_, err := store.SetFlashcardActivityZone(t.Context(), owner, 0, zone, now)
			results <- err
		}()
	}
	var saved, conflicted int
	for range 2 {
		var conflict *VersionConflict
		switch err := <-results; {
		case err == nil:
			saved++
		case errors.As(err, &conflict) && conflict.Revision == 1:
			conflicted++
		default:
			t.Errorf("unexpected start failure: %v", err)
		}
	}
	if saved != 1 || conflicted != 1 {
		t.Fatalf("saved %d, conflicted %d", saved, conflicted)
	}
}
