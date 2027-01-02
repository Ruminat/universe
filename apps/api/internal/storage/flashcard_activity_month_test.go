package storage

import (
	"errors"
	"testing"
	"time"
)

func TestFlashcardActivityMonth(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	other := addFlashcardActivityOtherUser(t, db)
	now := time.Date(2026, time.June, 10, 10, 0, 0, 0, time.UTC)

	if month, err := store.FlashcardActivityMonth(ctx, owner.UserID, "2026-02", now); err != nil || month != nil {
		t.Fatalf("month before tracking = %+v, %v", month, err)
	}
	owner.Key = "start"
	start := time.Date(2026, time.February, 9, 12, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", start); err != nil {
		t.Fatal(err)
	}
	for _, event := range []struct {
		user, key, date, kind string
		card                  int
		synced, undone        bool
	}{
		{owner.UserID, "a", "2026-02-28", "practice", 1, false, false},
		{owner.UserID, "b", "2026-02-28", "review", 1, true, false},
		{owner.UserID, "undone", "2026-02-27", "review", 2, false, true},
		{owner.UserID, "next-month", "2026-03-01", "review", 3, false, false},
		{owner.UserID, "future", "2026-06-11", "review", 4, false, false},
		{other.UserID, "foreign", "2026-02-20", "review", 5, false, false},
	} {
		if _, err := db.ExecContext(ctx, `INSERT INTO flashcard_activity_events
			(user_id, actor, request_key, card_id, kind, rating, accepted_revision, occurred_at, local_date, dated_by_sync, undone)
			VALUES (?, 'user', ?, ?, ?, 'remember', 1, ?, ?, ?, ?)`,
			event.user, event.key, event.card, event.kind, start.UnixMilli(), event.date, event.synced, event.undone); err != nil {
			t.Fatal(err)
		}
	}

	february, err := store.FlashcardActivityMonth(ctx, owner.UserID, "2026-02", now)
	if err != nil {
		t.Fatal(err)
	}
	if february.Month != "2026-02" || len(february.Days) != 28 {
		t.Fatalf("unexpected month: %+v", february)
	}
	for index, day := range february.Days {
		want := flashcardActivityDay{
			Date:    time.Date(2026, time.February, index+1, 0, 0, 0, 0, time.UTC).Format(time.DateOnly),
			Tracked: index >= 8,
		}
		if index == 27 {
			want.Answers, want.Unique, want.Practice, want.DatedBySync = 2, 1, 1, 1
		}
		if day != want {
			t.Errorf("day %d = %+v, want %+v", index+1, day, want)
		}
	}

	june, err := store.FlashcardActivityMonth(ctx, owner.UserID, "2026-06", now)
	if err != nil {
		t.Fatal(err)
	}
	if len(june.Days) != 30 || june.Days[10].Answers != 0 {
		t.Fatalf("future answers leaked into the current month: %+v", june)
	}
	for _, invalid := range []string{"2026", "2026-13", "2026-2", "2026-02-01"} {
		if _, err := store.FlashcardActivityMonth(ctx, owner.UserID, invalid, now); !errors.Is(err, ErrInvalid) {
			t.Errorf("month %q error = %v, want ErrInvalid", invalid, err)
		}
	}
}
