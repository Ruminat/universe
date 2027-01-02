package storage

import (
	"database/sql"
	"encoding/json"
	"slices"
	"testing"
	"time"
)

const flashcardActivityOtherUser = "00000000000000000000000000000001"

func addFlashcardActivityOtherUser(t *testing.T, db *sql.DB) Request {
	t.Helper()
	if _, err := db.ExecContext(t.Context(), `INSERT INTO users(id, email) VALUES (?, 'another@example.test')`, flashcardActivityOtherUser); err != nil {
		t.Fatal(err)
	}
	return Request{UserID: flashcardActivityOtherUser, Actor: "user"}
}

func TestFlashcardActivityReadBeforeTracking(t *testing.T) {
	t.Parallel()
	store := NewUniverse(schemaDB(t, UniverseSchema))
	owner := testOwner(t, store)
	started, err := store.FlashcardActivityStarted(t.Context(), owner.UserID)
	if err != nil || started {
		t.Fatalf("tracking started = %t, %v", started, err)
	}
	activity, err := store.FlashcardActivity(t.Context(), owner.UserID, "", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(activity)
	if err != nil || string(encoded) != `{"started":false}` {
		t.Fatalf("unstarted summary = %s, %v", encoded, err)
	}
}

func TestFlashcardActivityReadRoundAndDailyHistory(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	other := addFlashcardActivityOtherUser(t, db)
	start := time.Date(2026, time.May, 31, 22, 0, 0, 0, time.UTC)
	owner.Key = "start"
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "Europe/Berlin", start); err != nil {
		t.Fatal(err)
	}
	owner.Key = "switch-zone"
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 1, "UTC", start.Add(16*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if started, err := store.FlashcardActivityStarted(ctx, owner.UserID); err != nil || !started {
		t.Fatalf("tracking started = %t, %v", started, err)
	}
	const firstRound = "f47ac10b-58cc-4372-a567-0e02b2c3d479"
	const laterRound = "f47ac10b-58cc-4372-a567-0e02b2c3d480"
	for _, event := range []struct {
		user, key, date, kind, round string
		card, size                   int
		synced                       bool
	}{
		{owner.UserID, "before", "2026-06-01", "review", "", 10, 0, false},
		{owner.UserID, "r1-a", "2026-06-01", "practice", firstRound, 10, 0, false},
		{owner.UserID, "r1-b", "2026-06-02", "review", firstRound, 20, 2, true},
		{other.UserID, "foreign", "2026-06-02", "review", firstRound, 21, 1, true},
		{owner.UserID, "r2-a", "2026-06-02", "review", laterRound, 31, 0, false},
		{owner.UserID, "r2-b", "2026-06-02", "review", laterRound, 32, 0, false},
		{owner.UserID, "r2-c", "2026-06-02", "review", laterRound, 33, 0, false},
		{owner.UserID, "r2-d", "2026-06-02", "review", laterRound, 34, 4, false},
	} {
		if _, err := db.ExecContext(ctx, `INSERT INTO flashcard_activity_events
			(user_id, actor, request_key, card_id, kind, rating, accepted_revision, occurred_at,
			local_date, dated_by_sync, round, round_size)
			VALUES (?, 'user', ?, ?, ?, 'remember', 1, ?, ?, ?, NULLIF(?, ''), NULLIF(?, 0))`,
			event.user, event.key, event.card, event.kind, start.UnixMilli(), event.date, event.synced, event.round, event.size); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Date(2026, time.June, 3, 10, 0, 0, 0, time.UTC)
	activity, err := store.FlashcardActivity(ctx, owner.UserID, firstRound, now)
	if err != nil {
		t.Fatal(err)
	}
	if !activity.Started || activity.Revision != 2 || activity.TimeZone != "UTC" || !activity.TrackingSince.Equal(start) ||
		activity.LocalDate != "2026-06-03" || !activity.ServerNow.Equal(now) || activity.NextDayAt.Format(time.RFC3339) != "2026-06-04T00:00:00Z" {
		t.Fatalf("unexpected zone snapshot: %+v", activity.flashcardActivityDetails)
	}
	if activity.CurrentStreak != 2 || activity.LifetimeUnique != 6 || activity.DueTomorrow != 0 {
		t.Fatalf("unexpected totals: %+v", activity.flashcardActivitySummary)
	}
	if len(activity.Days) != 28 || !slices.Equal(activity.Days[24:], []flashcardActivityDay{
		{Date: "2026-05-31"},
		{Date: "2026-06-01", Tracked: true, Answers: 2, Unique: 1, Practice: 1},
		{Date: "2026-06-02", Tracked: true, Answers: 5, Unique: 5, DatedBySync: 1},
		{Date: "2026-06-03", Tracked: true},
	}) {
		t.Fatalf("unexpected daily history: %+v", activity.Days)
	}
	if activity.Round == nil || !activity.Round.Complete || activity.Round.Accepted != 2 || activity.Round.DatedBySync != 1 || len(activity.Round.Achievements) != 2 {
		t.Fatalf("unexpected selected round: %+v", activity.Round)
	}
	two := 2
	expectFlashcardAchievements(t, activity.Round.Achievements, "streak.2", "streak", &two, "2026-06-02")
	expectFlashcardAchievements(t, activity.Round.Achievements, "first.finish", "firstFinish", nil, "2026-06-02")
	five := 5
	expectFlashcardAchievements(t, activity.Achievements, "volume.5", "volume", &five, "2026-06-02")
	if _, err := db.ExecContext(ctx, `UPDATE flashcard_activity_events SET undone = 1 WHERE user_id = ? AND request_key = 'r1-b'`, owner.UserID); err != nil {
		t.Fatal(err)
	}
	activity, err = store.FlashcardActivity(ctx, owner.UserID, firstRound, now)
	if err != nil {
		t.Fatal(err)
	}
	if activity.Round == nil || activity.Round.Complete || activity.Round.Accepted != 1 || activity.Round.DatedBySync != 0 || len(activity.Round.Achievements) != 0 {
		t.Fatalf("unexpected round after undo: %+v", activity.Round)
	}
	expectFlashcardAchievements(t, activity.Achievements, "first.finish", "firstFinish", nil, "2026-06-02")
	expectFlashcardAchievements(t, activity.Achievements, "volume.5", "volume", &five)
}

func TestFlashcardActivityRoundRecordRequiresContributionToRecordDay(t *testing.T) {
	t.Parallel()
	for _, scenario := range []struct {
		name            string
		firstOnlineDate string
		roundDate       string
		wantAward       bool
	}{
		{"late round on previous date", "2026-06-02", "2026-06-01", false},
		{"same day round with a new card", "2026-06-01", "2026-06-02", true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			ctx := t.Context()
			db := schemaDB(t, UniverseSchema)
			store := NewUniverse(db)
			owner := testOwner(t, store)
			start := time.Date(2026, time.June, 1, 0, 0, 0, 0, time.UTC)
			if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "UTC", start); err != nil {
				t.Fatal(err)
			}
			const today = "2026-06-02"
			const round = "f47ac10b-58cc-4372-a567-0e02b2c3d479"
			for index, date := range []string{scenario.firstOnlineDate, today, today, today, today, scenario.roundDate} {
				eventRound := ""
				if index == 5 {
					eventRound = round
				}
				occurredAt, err := time.Parse(time.DateOnly, date)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := db.ExecContext(ctx, `INSERT INTO flashcard_activity_events
					(user_id, actor, request_key, card_id, kind, rating, accepted_revision, occurred_at,
					local_date, round, round_size)
					VALUES (?, 'user', ?, ?, 'review', 'again', 1, ?, ?, NULLIF(?, ''), CASE WHEN ? <> '' THEN 1 END)`,
					owner.UserID, index, index+1, occurredAt.UnixMilli(), date, eventRound, eventRound); err != nil {
					t.Fatal(err)
				}
			}
			activity, err := store.FlashcardActivity(ctx, owner.UserID, round, start.Add(36*time.Hour))
			if err != nil {
				t.Fatal(err)
			}
			expectFlashcardAchievements(t, activity.Achievements, "record.day", "record", nil, today)
			if activity.Round == nil || !activity.Round.Complete {
				t.Fatalf("expected completed round, got %+v", activity.Round)
			}
			five := 5
			if scenario.wantAward {
				expectFlashcardAchievements(t, activity.Round.Achievements, "record.day", "record", nil, today)
				expectFlashcardAchievements(t, activity.Round.Achievements, "volume.5", "volume", &five, today)
			} else {
				expectFlashcardAchievements(t, activity.Round.Achievements, "record.day", "record", nil)
				expectFlashcardAchievements(t, activity.Round.Achievements, "volume.5", "volume", &five)
				two := 2
				expectFlashcardAchievements(t, activity.Round.Achievements, "streak.2", "streak", &two, today)
			}
		})
	}
}

func TestFlashcardActivityDueTomorrowUsesLocalDayAndOwner(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	other := addFlashcardActivityOtherUser(t, db)
	now := time.Date(2026, time.March, 28, 12, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "Europe/Berlin", now); err != nil {
		t.Fatal(err)
	}
	tomorrow := time.Date(2026, time.March, 28, 23, 0, 0, 0, time.UTC)
	followingDay := tomorrow.Add(23 * time.Hour)
	for _, entry := range []struct {
		user     Request
		dueAt    int64
		progress bool
	}{
		{owner, now.Add(-time.Millisecond).UnixMilli(), true},
		{owner, tomorrow.Add(-time.Millisecond).UnixMilli(), true},
		{owner, tomorrow.UnixMilli(), true},
		{owner, followingDay.Add(-time.Millisecond).UnixMilli(), true},
		{owner, followingDay.UnixMilli(), true},
		{other, tomorrow.UnixMilli(), true},
		{owner, 0, true},
		{owner, 0, false},
	} {
		id, err := store.CreateFlashcard(ctx, entry.user, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
		if err != nil {
			t.Fatal(err)
		}
		if entry.progress {
			if _, err := db.ExecContext(ctx, `INSERT INTO flashcard_progress(card_id, revision, due_at, interval_days, again)
				VALUES (?, 1, ?, 1, 0)`, id, entry.dueAt); err != nil {
				t.Fatal(err)
			}
		}
	}
	activity, err := store.FlashcardActivity(ctx, owner.UserID, "", now)
	if err != nil {
		t.Fatal(err)
	}
	if activity.DueTomorrow != 2 || !activity.NextDayAt.Equal(tomorrow) || activity.Round != nil {
		t.Fatalf("due tomorrow = %d, next day = %s, round = %v", activity.DueTomorrow, activity.NextDayAt, activity.Round)
	}
}

func TestFlashcardActivityDueTomorrowWhenCalendarSkipsTheDate(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	now := time.Date(2011, time.December, 30, 8, 0, 0, 0, time.UTC)
	if _, err := store.SetFlashcardActivityZone(ctx, owner, 0, "Pacific/Apia", now); err != nil {
		t.Fatal(err)
	}
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO flashcard_progress(card_id, revision, due_at, interval_days, again)
		VALUES (?, 1, ?, 1, 0)`, id, now.Add(3*time.Hour).UnixMilli()); err != nil {
		t.Fatal(err)
	}
	activity, err := store.FlashcardActivity(ctx, owner.UserID, "", now)
	if err != nil {
		t.Fatal(err)
	}
	if activity.LocalDate != "2011-12-29" || activity.DueTomorrow != 0 {
		t.Fatalf("date = %s, due tomorrow = %d", activity.LocalDate, activity.DueTomorrow)
	}
}
