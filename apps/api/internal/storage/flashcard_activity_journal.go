package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type FlashcardActivityReview struct {
	ReceivedAt, SentAt, AnsweredAt time.Time
	ClockUncertain                 bool
	Round                          string
	RoundSize                      *int
}

// The zone selected at the estimated answer time also determines whether
// tracking was active. Look it up in the card query under the write lock.
const flashcardActivityZoneAtSQL = `coalesce((SELECT zone FROM flashcard_activity_zones
	WHERE user_id = f.user_id AND starts_at <= ?
	ORDER BY starts_at DESC, revision DESC LIMIT 1), '')`

func writeFlashcardActivity(ctx context.Context, tx *sql.Tx, request Request, activity FlashcardActivityReview,
	id, revision int64, kind, rating, zone string, occurredAt time.Time, datedBySync bool,
) error {
	location, err := flashcardActivityLocation(zone)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO flashcard_activity_events
		(user_id, actor, request_key, card_id, kind, rating, accepted_revision, occurred_at, local_date, dated_by_sync, round, round_size)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, nullif(?, ''), ?)`,
		request.UserID, request.Actor, request.Key, id, kind, rating, revision, occurredAt.UnixMilli(),
		occurredAt.In(location).Format(time.DateOnly), datedBySync, activity.Round, activity.RoundSize)
	return err
}

// api_requests stores revisions as integers. Reserve a value outside the
// card revision range so retries replay the activity-only receipt.
const flashcardUndoneDeletedRevision = -1

func undoFlashcardActivity(ctx context.Context, tx *sql.Tx, request Request,
	id, expected int64, reviewKey string, practice bool,
) (bool, error) {
	result, err := tx.ExecContext(ctx, `UPDATE flashcard_activity_events SET undone = 1
		WHERE user_id = ? AND actor = ? AND request_key = ? AND card_id = ?
			AND undone = 0 AND (kind = 'practice') = ? AND (accepted_revision = ? OR ?)`,
		request.UserID, request.Actor, reviewKey, id, practice, expected, practice)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count == 1, err
}

func (u *Universe) RecordFlashcardPractice(ctx context.Context, request Request, id int64,
	rating string, activity FlashcardActivityReview,
) (int64, error) {
	if id < 1 || request.Key == "" || (rating != "remember" && rating != "again") {
		return 0, ErrInvalid
	}
	occurredAt, datedBySync := flashcardActivityTime(activity.ReceivedAt, activity.SentAt, activity.AnsweredAt, activity.ClockUncertain)
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		var revision int64
		var zone string
		err := tx.QueryRowContext(ctx, `SELECT p.revision, `+flashcardActivityZoneAtSQL+`
			FROM flashcards f JOIN flashcard_progress p ON p.card_id = f.id
			WHERE f.user_id = ? AND f.id = ? AND p.due_at > 0`, occurredAt.UnixMilli(), request.UserID, id).
			Scan(&revision, &zone)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrMissing
		}
		if err != nil {
			return 0, err
		}
		if zone != "" {
			err = writeFlashcardActivity(ctx, tx, request, activity, id, revision, "practice", rating, zone, occurredAt, datedBySync)
		}
		return revision, err
	})
}

func (u *Universe) UndoFlashcardPractice(ctx context.Context, request Request, id int64,
	reviewKey string,
) (revision int64, deleted bool, err error) {
	if id < 1 || request.Key == "" || reviewKey == "" {
		return 0, false, ErrInvalid
	}
	revision, err = u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		var current int64
		err := tx.QueryRowContext(ctx, `SELECT coalesce(p.revision, 0)
			FROM flashcards f LEFT JOIN flashcard_progress p ON p.card_id = f.id
			WHERE f.user_id = ? AND f.id = ?`, request.UserID, id).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			current = flashcardUndoneDeletedRevision
		} else if err != nil {
			return 0, err
		}
		undone, err := undoFlashcardActivity(ctx, tx, request, id, 0, reviewKey, true)
		if err != nil {
			return 0, err
		}
		if !undone {
			return 0, ErrMissing
		}
		return current, nil
	})
	if err == nil && revision == flashcardUndoneDeletedRevision {
		return 0, true, nil
	}
	return revision, false, err
}
