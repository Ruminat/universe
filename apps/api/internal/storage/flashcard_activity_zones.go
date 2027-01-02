package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type FlashcardActivityZoneDateMismatch struct {
	CurrentDate, RequestedDate string
	NextAllowedAt              *time.Time
}

func (e *FlashcardActivityZoneDateMismatch) Error() string {
	return "activity zone date mismatch"
}

func (e *FlashcardActivityZoneDateMismatch) Unwrap() error { return ErrConflict }

func flashcardActivityZoneDateMismatch(now time.Time, current, requested *time.Location) *FlashcardActivityZoneDateMismatch {
	currentDate := now.In(current).Format(time.DateOnly)
	requestedDate := now.In(requested).Format(time.DateOnly)
	if currentDate == requestedDate {
		return nil
	}
	mismatch := &FlashcardActivityZoneDateMismatch{CurrentDate: currentDate, RequestedDate: requestedDate}
	limit := now.Add(72 * time.Hour)
	for now.Before(limit) {
		cursor := nextFlashcardActivityDay(now, current)
		// Evaluate both dates at the earliest boundary in either zone.
		if other := nextFlashcardActivityDay(now, requested); other.Before(cursor) {
			cursor = other
		}
		if cursor.After(limit) {
			break
		}
		if cursor.In(current).Format(time.DateOnly) == cursor.In(requested).Format(time.DateOnly) {
			mismatch.NextAllowedAt = &cursor
			break
		}
		now = cursor
	}
	return mismatch
}

func (u *Universe) SetFlashcardActivityZone(ctx context.Context, request Request, expected int64, zone string, now time.Time) (int64, error) {
	if request.AgentID != "" || expected < 0 {
		return 0, ErrInvalid
	}
	location, err := flashcardActivityLocation(zone)
	if err != nil {
		return 0, err
	}

	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		var revision, startsAt int64
		var currentZone string
		err := tx.QueryRowContext(ctx, `SELECT revision, starts_at, zone FROM flashcard_activity_zones
			WHERE user_id = ? ORDER BY revision DESC LIMIT 1`, request.UserID).Scan(&revision, &startsAt, &currentZone)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return 0, err
		}
		if revision != expected {
			return 0, &VersionConflict{Revision: revision}
		}
		if revision > 0 {
			current, err := flashcardActivityLocation(currentZone)
			if err != nil {
				return 0, err
			}
			if mismatch := flashcardActivityZoneDateMismatch(now, current, location); mismatch != nil {
				return 0, mismatch
			}
		}
		revision++
		_, err = tx.ExecContext(ctx, `INSERT INTO flashcard_activity_zones(user_id, revision, starts_at, zone)
			VALUES (?, ?, ?, ?)`, request.UserID, revision, max(startsAt, now.UnixMilli()), zone)
		return revision, err
	})
}
