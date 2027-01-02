package storage

import (
	"encoding/json"
	"slices"
	"strconv"
	"testing"
	"time"
)

func expectFlashcardAchievements(t *testing.T, achievements []flashcardActivityAchievement, id, kind string, threshold *int, dates ...string) {
	t.Helper()
	var gotDates []string
	for _, achievement := range achievements {
		if achievement.ID != id {
			continue
		}
		if achievement.Kind != kind || (achievement.Threshold == nil) != (threshold == nil) ||
			(threshold != nil && *achievement.Threshold != *threshold) {
			t.Fatalf("unexpected achievement for %s: %+v", id, achievement)
		}
		gotDates = append(gotDates, achievement.Date)
	}
	if !slices.Equal(gotDates, dates) {
		t.Fatalf("dates for %s = %v, want %v", id, gotDates, dates)
	}
}

func TestFlashcardActivityStreakThresholds(t *testing.T) {
	start := time.Date(2024, time.January, 1, 0, 0, 0, 0, time.UTC)
	days := make([]flashcardActivityDayRow, 366)
	for index := range days {
		days[index] = flashcardActivityDayRow{Date: start.AddDate(0, 0, index).Format(time.DateOnly), Answers: 1, Unique: 1}
	}
	days[0].FirstSeen = 1
	result := calculateFlashcardActivitySummary(days[len(days)-1].Date, "", days)

	if result.CurrentStreak != 366 || result.BestStreak != 366 || result.Next.Streak != nil {
		t.Fatalf("unexpected streak summary: %d, %d, %v", result.CurrentStreak, result.BestStreak, result.Next.Streak)
	}
	thresholds := []int{1, 2, 3, 7, 14, 21, 30, 60, 100, 180, 365}
	if len(result.Achievements) != len(thresholds) {
		t.Fatalf("got %d achievements, want %d", len(result.Achievements), len(thresholds))
	}
	for _, threshold := range thresholds {
		expectFlashcardAchievements(t, result.Achievements,
			"streak."+strconv.Itoa(threshold), "streak", &threshold, days[threshold-1].Date)
	}
}

func TestFlashcardActivityVolumeThresholds(t *testing.T) {
	day := "2026-06-01"
	rows := []flashcardActivityDayRow{{Date: day, Answers: 530, Unique: 500, Practice: 200, FirstSeen: 500}}
	result := calculateFlashcardActivitySummary(day, "", rows)

	for _, threshold := range []int{5, 10, 25, 50, 100, 200, 500} {
		expectFlashcardAchievements(t, result.Achievements, "volume."+strconv.Itoa(threshold), "volume", &threshold, day)
	}
	expectFlashcardAchievements(t, result.Achievements, "record.day", "record", nil)
	if result.Next.Volume != nil {
		t.Fatalf("next volume threshold = %v, want nil", result.Next.Volume)
	}
	result = calculateFlashcardActivitySummary("2026-06-02", "", rows)
	if result.Next.Volume == nil || *result.Next.Volume != 5 {
		t.Fatalf("next volume threshold after midnight = %v, want 5", result.Next.Volume)
	}
}

func TestFlashcardActivityLifetimeThresholdsUseFirstSeen(t *testing.T) {
	rows := []flashcardActivityDayRow{
		{Date: "2026-06-01", Answers: 100, Unique: 100, FirstSeen: 100},
		{Date: "2026-06-02", Answers: 510, Unique: 500, FirstSeen: 400},
		{Date: "2026-06-03", Answers: 730, Unique: 700, FirstSeen: 500},
	}
	result := calculateFlashcardActivitySummary("2026-06-03", "", rows)

	for index, threshold := range []int{100, 500, 1000} {
		expectFlashcardAchievements(t, result.Achievements, "total."+strconv.Itoa(threshold), "total", &threshold, rows[index].Date)
	}
	if result.LifetimeUnique != 1000 || result.Next.Total != nil {
		t.Fatalf("lifetime unique = %d, next = %v, want 1000 and nil", result.LifetimeUnique, result.Next.Total)
	}
}

func TestFlashcardActivityRecalculatesMissingAndBackfilledDays(t *testing.T) {
	rows := []flashcardActivityDayRow{
		{Date: "2026-03-28", Answers: 1, Unique: 1, FirstSeen: 1},
		{Date: "2026-03-31", Answers: 1, Unique: 1, Practice: 1, FirstSeen: 1},
		{Date: "2026-03-30", Answers: 1, Unique: 1, FirstSeen: 1},
	}
	result := calculateFlashcardActivitySummary("2026-04-01", "", rows)
	if result.CurrentStreak != 2 || result.BestStreak != 2 || result.Next.Streak == nil || *result.Next.Streak != 3 {
		t.Fatalf("before backfill: current = %d, best = %d, want 2 and 2", result.CurrentStreak, result.BestStreak)
	}
	one := 1
	expectFlashcardAchievements(t, result.Earned, "streak.1", "streak", &one, "2026-03-28", "2026-03-30")
	expectFlashcardAchievements(t, result.Achievements, "streak.1", "streak", &one, "2026-03-28")
	if rows[1].Date != "2026-03-31" {
		t.Fatal("summary changed the caller's row order")
	}
	rows = append(rows, flashcardActivityDayRow{Date: "2026-03-29", Answers: 1, Unique: 1, FirstSeen: 1})
	result = calculateFlashcardActivitySummary("2026-04-01", "", rows)
	if result.CurrentStreak != 4 || result.BestStreak != 4 {
		t.Fatalf("after backfill: current = %d, best = %d, want 4 and 4", result.CurrentStreak, result.BestStreak)
	}
	two := 2
	expectFlashcardAchievements(t, result.Achievements, "streak.2", "streak", &two, "2026-03-29")
	rows[1] = flashcardActivityDayRow{Date: "2026-03-31"}
	result = calculateFlashcardActivitySummary("2026-04-01", "", rows)
	if result.CurrentStreak != 0 || result.BestStreak != 3 {
		t.Fatalf("after undo: current = %d, best = %d, want 0 and 3", result.CurrentStreak, result.BestStreak)
	}
}

func TestFlashcardActivityRecordsKeepTheEarliestTiedDay(t *testing.T) {
	rows := []flashcardActivityDayRow{
		{Date: "2026-06-01", Answers: 2, Unique: 2},
		{Date: "2026-06-02", Answers: 4, Unique: 4},
		{Date: "2026-06-03", Answers: 5, Unique: 5},
		{Date: "2026-06-04", Answers: 8, Unique: 5},
		{Date: "2026-06-05", Answers: 6, Unique: 6},
		{Date: "2026-06-06", Answers: 10, Unique: 6},
	}
	result := calculateFlashcardActivitySummary("2026-06-06", "", rows)

	if result.BestDay == nil || *result.BestDay != (flashcardActivityBestDay{Date: "2026-06-05", Unique: 6}) {
		t.Fatalf("best day = %+v, want June 5 with 6 cards", result.BestDay)
	}
	expectFlashcardAchievements(t, result.Earned, "record.day", "record", nil, "2026-06-03", "2026-06-05")
	expectFlashcardAchievements(t, result.Achievements, "record.day", "record", nil, "2026-06-03")
	five := 5
	expectFlashcardAchievements(t, result.Earned, "volume.5", "volume", &five, "2026-06-03", "2026-06-04", "2026-06-05", "2026-06-06")
	expectFlashcardAchievements(t, result.Achievements, "volume.5", "volume", &five, "2026-06-03")
}

func TestFlashcardActivityFirstFinishUsesItsOwnDate(t *testing.T) {
	rows := []flashcardActivityDayRow{
		{Date: "2026-06-01", Answers: 1, Unique: 1, FirstSeen: 1},
		{Date: "2026-06-02", Answers: 1, Unique: 1, FirstSeen: 1},
	}
	result := calculateFlashcardActivitySummary("2026-06-02", "2026-06-01", rows)
	expectFlashcardAchievements(t, result.Achievements, "first.finish", "firstFinish", nil, "2026-06-01")
	if result.Achievements[1].ID != "first.finish" {
		t.Fatalf("achievements must be chronological: %+v", result.Achievements)
	}
}

func TestFlashcardActivityEmptySummaryHasKnownZeroes(t *testing.T) {
	result := calculateFlashcardActivitySummary("2026-06-01", "", nil)
	encoded, err := json.Marshal(result)
	const want = `{"currentStreak":0,"bestStreak":0,"bestDay":null,"lifetimeUnique":0,"next":{"streak":1,"volume":5,"total":100},"achievements":[]}`
	if err != nil || string(encoded) != want {
		t.Fatalf("empty summary = %s (%v), want %s", encoded, err, want)
	}
}
