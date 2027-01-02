package storage

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"time"
)

type FlashcardActivity struct {
	Started bool `json:"started"`
	*flashcardActivityDetails
}

type flashcardActivityDetails struct {
	Revision      int64                   `json:"revision"`
	ServerNow     time.Time               `json:"serverNow"`
	LocalDate     string                  `json:"localDate"`
	NextDayAt     time.Time               `json:"nextDayAt"`
	TimeZone      string                  `json:"timeZone"`
	TrackingSince time.Time               `json:"trackingSince"`
	DueTomorrow   int                     `json:"dueTomorrow"`
	Days          []flashcardActivityDay  `json:"days"`
	Round         *flashcardActivityRound `json:"round"`
	flashcardActivitySummary
}

type flashcardActivityDay struct {
	Date        string `json:"date"`
	Tracked     bool   `json:"tracked"`
	Answers     int    `json:"answers"`
	Unique      int    `json:"unique"`
	Practice    int    `json:"practice"`
	DatedBySync int    `json:"datedBySync"`
}

type flashcardActivityRound struct {
	ID           string                         `json:"id"`
	Accepted     int                            `json:"accepted"`
	Complete     bool                           `json:"complete"`
	DatedBySync  int                            `json:"datedBySync"`
	Achievements []flashcardActivityAchievement `json:"achievements"`
}

func (u *Universe) FlashcardActivityStarted(ctx context.Context, userID string) (bool, error) {
	var started bool
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		return u.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM flashcard_activity_zones WHERE user_id = ?)`, userID).Scan(&started)
	})
	return started, err
}

func (u *Universe) FlashcardActivity(ctx context.Context, userID, round string, now time.Time) (FlashcardActivity, error) {
	var activity FlashcardActivity
	err := retryTursoRead(ctx, func(ctx context.Context) (err error) {
		tx, err := u.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		if err != nil {
			return err
		}
		defer func() {
			if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
				err = errors.Join(err, rollbackErr)
			}
		}()
		activity, err = readFlashcardActivity(ctx, tx, userID, round, now)
		return err
	})
	return activity, err
}

type flashcardActivityZoneSnapshot struct {
	revision  int64
	name      string
	location  *time.Location
	startedAt time.Time
	firstDate string
}

// Returns nil until tracking starts.
func readFlashcardActivityZoneSnapshot(ctx context.Context, tx *sql.Tx, userID string) (*flashcardActivityZoneSnapshot, error) {
	var result flashcardActivityZoneSnapshot
	var startedAt int64
	var firstZone string
	err := tx.QueryRowContext(ctx, `SELECT latest.revision, latest.zone, first.starts_at, first.zone
		FROM flashcard_activity_zones AS latest
		JOIN flashcard_activity_zones AS first ON first.user_id = latest.user_id AND first.revision = 1
		WHERE latest.user_id = ? ORDER BY latest.revision DESC LIMIT 1`, userID).
		Scan(&result.revision, &result.name, &startedAt, &firstZone)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil //nolint:nilnil // Tracking has not started.
	}
	if err != nil {
		return nil, err
	}
	if result.location, err = flashcardActivityLocation(result.name); err != nil {
		return nil, err
	}
	initialLocation, err := flashcardActivityLocation(firstZone)
	if err != nil {
		return nil, err
	}
	result.startedAt = time.UnixMilli(startedAt).UTC()
	result.firstDate = result.startedAt.In(initialLocation).Format(time.DateOnly)
	return &result, nil
}

func readFlashcardActivity(ctx context.Context, tx *sql.Tx, userID, round string, now time.Time) (FlashcardActivity, error) {
	var detail flashcardActivityDetails
	zones, err := readFlashcardActivityZoneSnapshot(ctx, tx, userID)
	if err != nil || zones == nil {
		return FlashcardActivity{}, err
	}
	location := zones.location
	detail.Revision = zones.revision
	detail.TimeZone = zones.name
	detail.ServerNow = now.UTC()
	detail.LocalDate = now.In(location).Format(time.DateOnly)
	detail.NextDayAt = nextFlashcardActivityDay(now, location).UTC()
	detail.TrackingSince = zones.startedAt
	daily, err := readFlashcardActivityDaily(ctx, tx, userID, detail.LocalDate, math.MaxInt64, "")
	if err != nil {
		return FlashcardActivity{}, err
	}
	detail.flashcardActivitySummary = calculateFlashcardActivitySummary(detail.LocalDate, daily.firstFinishDate, daily.days)
	detail.Days = daily.recentDays(now.In(location), zones.firstDate)
	detail.DueTomorrow, err = readFlashcardsDueTomorrow(ctx, tx, userID, now.In(location), detail.NextDayAt)
	if err != nil {
		return FlashcardActivity{}, err
	}
	if round != "" {
		detail.Round, err = readFlashcardActivityRound(ctx, tx, userID, detail.LocalDate, round)
		if err != nil {
			return FlashcardActivity{}, err
		}
	}
	return FlashcardActivity{Started: true, flashcardActivityDetails: &detail}, nil
}

func readFlashcardsDueTomorrow(ctx context.Context, tx *sql.Tx, userID string, localNow, nextDayAt time.Time) (int, error) {
	year, month, day := localNow.Date()
	tomorrow := time.Date(year, month, day+1, 0, 0, 0, 0, time.UTC).Format(time.DateOnly)
	if nextDayAt.In(localNow.Location()).Format(time.DateOnly) != tomorrow {
		return 0, nil
	}
	followingDayAt := nextFlashcardActivityDay(nextDayAt, localNow.Location())
	var count int
	err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM flashcards AS f
		JOIN flashcard_progress AS p ON p.card_id = f.id
		WHERE f.user_id = ? AND p.due_at > 0 AND p.due_at >= ? AND p.due_at < ?`,
		userID, nextDayAt.UnixMilli(), followingDayAt.UnixMilli()).Scan(&count)
	return count, err
}

type flashcardActivityDaily struct {
	days            []flashcardActivityDayRow
	syncCounts      map[string]int
	firstFinishDate string
}

const flashcardActivityDailySQL = `WITH active AS (
	SELECT card_id, local_date, kind, dated_by_sync, round, round_size
	FROM flashcard_activity_events
	WHERE user_id = ? AND undone = 0 AND local_date <= ? AND id <= ? AND (? = '' OR round IS NOT ?)
), daily AS (
	SELECT local_date, COUNT(*) AS answers, COUNT(DISTINCT card_id) AS unique_cards,
		SUM(kind = 'practice') AS practice, SUM(dated_by_sync) AS synced
	FROM active GROUP BY local_date
), first_seen AS (
	SELECT local_date, COUNT(*) AS first_seen_count
	FROM (SELECT MIN(local_date) AS local_date FROM active GROUP BY card_id)
	GROUP BY local_date
), completed AS (
	SELECT MAX(local_date) AS finish_date FROM active WHERE round IS NOT NULL
	GROUP BY round HAVING COUNT(*) = MAX(round_size)
), first_finish AS (
	SELECT MIN(finish_date) AS finish_date FROM completed
)
SELECT local_date, answers, unique_cards, practice, synced, COALESCE(first_seen_count, 0), finish_date
FROM daily LEFT JOIN first_seen USING (local_date) CROSS JOIN first_finish ORDER BY local_date`

func readFlashcardActivityDaily(ctx context.Context, tx *sql.Tx, userID, today string, cutoff int64, excludedRound string) (_ flashcardActivityDaily, err error) {
	rows, err := tx.QueryContext(ctx, flashcardActivityDailySQL, userID, today, cutoff, excludedRound, excludedRound)
	if err != nil {
		return flashcardActivityDaily{}, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	result := flashcardActivityDaily{syncCounts: make(map[string]int)}
	for rows.Next() {
		var day flashcardActivityDayRow
		var synced int
		var firstFinish sql.NullString
		if err := rows.Scan(&day.Date, &day.Answers, &day.Unique, &day.Practice, &synced, &day.FirstSeen, &firstFinish); err != nil {
			return flashcardActivityDaily{}, err
		}
		result.days = append(result.days, day)
		if synced > 0 {
			result.syncCounts[day.Date] = synced
		}
		result.firstFinishDate = firstFinish.String
	}
	return result, rows.Err()
}

func (daily flashcardActivityDaily) recentDays(today time.Time, firstDate string) []flashcardActivityDay {
	const historyDays = 28
	year, month, day := today.Date()
	return daily.calendar(time.Date(year, month, day-(historyDays-1), 0, 0, 0, 0, time.UTC), historyDays, firstDate)
}

// The last row must not be later than the last requested date.
func (daily flashcardActivityDaily) calendar(start time.Time, count int, firstDate string) []flashcardActivityDay {
	result := make([]flashcardActivityDay, count)
	for index := range result {
		date := start.AddDate(0, 0, index).Format(time.DateOnly)
		result[index] = flashcardActivityDay{Date: date, Tracked: date >= firstDate, DatedBySync: daily.syncCounts[date]}
	}
	left := len(daily.days) - 1
	for right := len(result) - 1; right >= 0 && left >= 0; right-- {
		if result[right].Date == daily.days[left].Date {
			result[right].Answers = daily.days[left].Answers
			result[right].Unique = daily.days[left].Unique
			result[right].Practice = daily.days[left].Practice
			left--
		}
	}
	return result
}

func readFlashcardActivityRound(ctx context.Context, tx *sql.Tx, userID, today, round string) (*flashcardActivityRound, error) {
	result := flashcardActivityRound{ID: round, Achievements: make([]flashcardActivityAchievement, 0)}
	var cutoff sql.NullInt64
	var size sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT MAX(id), COUNT(CASE WHEN undone = 0 THEN 1 END),
		COALESCE(SUM(CASE WHEN undone = 0 THEN dated_by_sync END), 0),
		MAX(CASE WHEN undone = 0 THEN round_size END)
		FROM flashcard_activity_events WHERE user_id = ? AND round = ?`, userID, round).
		Scan(&cutoff, &result.Accepted, &result.DatedBySync, &size)
	if err != nil || !cutoff.Valid {
		return nil, err
	}
	result.Complete = size.Valid && int64(result.Accepted) == size.Int64
	if result.Accepted == 0 {
		return &result, nil
	}
	withRound, err := readFlashcardActivityDaily(ctx, tx, userID, today, cutoff.Int64, "")
	if err != nil {
		return nil, err
	}
	withoutRound, err := readFlashcardActivityDaily(ctx, tx, userID, today, cutoff.Int64, round)
	if err != nil {
		return nil, err
	}
	with := calculateFlashcardActivitySummary(today, withRound.firstFinishDate, withRound.days)
	without := calculateFlashcardActivitySummary(today, withoutRound.firstFinishDate, withoutRound.days)
	previous := make(map[flashcardAchievementKey]bool, len(without.Earned))
	for _, achievement := range without.Earned {
		previous[flashcardRoundAchievementKey(achievement)] = true
	}
	roundUniqueByDate := make(map[string]int, len(withRound.days))
	for _, day := range withRound.days {
		roundUniqueByDate[day.Date] = day.Unique
	}
	for _, day := range withoutRound.days {
		roundUniqueByDate[day.Date] -= day.Unique
	}
	for _, achievement := range with.Earned {
		if previous[flashcardRoundAchievementKey(achievement)] {
			continue
		}
		// An older answer can establish a baseline for a later day's record.
		// Only credit daily awards to a round that added unique cards on that day.
		if (achievement.Kind == "record" || achievement.Kind == "volume") &&
			roundUniqueByDate[achievement.Date] <= 0 {
			continue
		}
		result.Achievements = append(result.Achievements, achievement)
	}
	return &result, nil
}

type flashcardAchievementKey struct{ id, date string }

func flashcardRoundAchievementKey(achievement flashcardActivityAchievement) flashcardAchievementKey {
	switch achievement.Kind {
	case "streak", "volume", "record":
		return flashcardAchievementKey{id: achievement.ID, date: achievement.Date}
	default:
		return flashcardAchievementKey{id: achievement.ID}
	}
}
