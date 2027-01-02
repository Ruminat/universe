package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type FlashcardActivityMonth struct {
	Month string                 `json:"month"`
	Days  []flashcardActivityDay `json:"days"`
}

// FlashcardActivityMonth returns every calendar date of a YYYY-MM month.
// The result is nil until tracking starts.
func (u *Universe) FlashcardActivityMonth(ctx context.Context, userID, month string, now time.Time) (*FlashcardActivityMonth, error) {
	start, err := time.Parse("2006-01", month)
	if err != nil {
		return nil, ErrInvalid
	}
	var result *FlashcardActivityMonth
	err = retryTursoRead(ctx, func(ctx context.Context) (err error) {
		tx, err := u.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		if err != nil {
			return err
		}
		defer func() {
			if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
				err = errors.Join(err, rollbackErr)
			}
		}()
		result, err = readFlashcardActivityMonth(ctx, tx, userID, start, now)
		return err
	})
	return result, err
}

func readFlashcardActivityMonth(ctx context.Context, tx *sql.Tx, userID string, start, now time.Time) (*FlashcardActivityMonth, error) {
	zones, err := readFlashcardActivityZoneSnapshot(ctx, tx, userID)
	if err != nil || zones == nil {
		return nil, err
	}
	end := start.AddDate(0, 1, -1)
	lastDate := min(end.Format(time.DateOnly), now.In(zones.location).Format(time.DateOnly))
	daily, err := readFlashcardActivityMonthDaily(ctx, tx, userID, start.Format(time.DateOnly), lastDate)
	if err != nil {
		return nil, err
	}
	return &FlashcardActivityMonth{
		Month: start.Format("2006-01"),
		Days:  daily.calendar(start, end.Day(), zones.firstDate),
	}, nil
}

func readFlashcardActivityMonthDaily(ctx context.Context, tx *sql.Tx, userID, firstDate, lastDate string) (_ flashcardActivityDaily, err error) {
	rows, err := tx.QueryContext(ctx, `SELECT local_date, COUNT(*), COUNT(DISTINCT card_id),
		SUM(kind = 'practice'), SUM(dated_by_sync)
		FROM flashcard_activity_events
		WHERE user_id = ? AND undone = 0 AND local_date BETWEEN ? AND ?
		GROUP BY local_date ORDER BY local_date`, userID, firstDate, lastDate)
	if err != nil {
		return flashcardActivityDaily{}, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	result := flashcardActivityDaily{syncCounts: make(map[string]int)}
	for rows.Next() {
		var day flashcardActivityDayRow
		var synced int
		if err := rows.Scan(&day.Date, &day.Answers, &day.Unique, &day.Practice, &synced); err != nil {
			return flashcardActivityDaily{}, err
		}
		result.days = append(result.days, day)
		result.syncCounts[day.Date] = synced
	}
	return result, rows.Err()
}
