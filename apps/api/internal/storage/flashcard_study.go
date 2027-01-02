package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type FlashcardCounts struct {
	Total     int        `json:"total"`
	Due       int        `json:"due"`
	NewCount  int        `json:"newCount"`
	NextDueAt *time.Time `json:"nextDueAt,omitempty"`
}

type FlashcardDeck struct {
	Deck string `json:"deck"`
	FlashcardCounts
}

type StudyCard struct {
	Flashcard
	Revision        int64 `json:"revision"`
	New             bool  `json:"new"`
	RememberSeconds int   `json:"rememberSeconds"`
	AgainSeconds    int   `json:"againSeconds"`
}

type FlashcardStudy struct {
	FlashcardCounts
	Now            time.Time       `json:"now"`
	Decks          []FlashcardDeck `json:"decks"`
	Items          []StudyCard     `json:"items"`
	CurrentPresent *bool           `json:"currentPresent,omitempty"`
}

const (
	againSeconds = 60
	daySeconds   = 24 * 60 * 60
)

// During relearning, days holds the reduced interval until the learner has
// recalled the answer again a day after the short retry.
func rememberSeconds(days int, again, recovering bool) int {
	if again {
		if days == 0 {
			return 10 * 60
		}
		return daySeconds
	}
	if recovering {
		return days * daySeconds
	}
	switch days {
	case 0:
		return daySeconds
	case 1:
		return 3 * daySeconds
	case 3:
		return 7 * daySeconds
	case 14:
		return 30 * daySeconds
	default:
		return min(365, 2*days) * daySeconds
	}
}

func (u *Universe) ReviewFlashcard(ctx context.Context, request Request, id, expected int64, rating string, now time.Time) (int64, error) {
	return u.ReviewFlashcardWithActivity(ctx, request, id, expected, rating, now, FlashcardActivityReview{ReceivedAt: now})
}

func (u *Universe) ReviewFlashcardWithActivity(ctx context.Context, request Request, id, expected int64,
	rating string, now time.Time, activity FlashcardActivityReview,
) (int64, error) {
	if id < 1 || expected < 0 || (rating != "remember" && rating != "again") {
		return 0, ErrInvalid
	}
	occurredAt, datedBySync := flashcardActivityTime(activity.ReceivedAt, activity.SentAt, activity.AnsweredAt, activity.ClockUncertain)
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		// Card IDs are globally unique. Resolve ownership before touching the
		// schedule, under the same write lock as the idempotency receipt.
		var revision, dueAt int64
		var days int
		var again, recovering bool
		var zone string
		err := tx.QueryRowContext(ctx, `SELECT coalesce(p.revision, 0), coalesce(p.due_at, 0),
			coalesce(p.interval_days, 0), coalesce(p.again, 0), coalesce(p.recovering, 0), `+flashcardActivityZoneAtSQL+`
			FROM flashcards f LEFT JOIN flashcard_progress p ON p.card_id = f.id
			WHERE f.user_id = ? AND f.id = ?`, occurredAt.UnixMilli(), request.UserID, id).
			Scan(&revision, &dueAt, &days, &again, &recovering, &zone)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrMissing
		}
		if err != nil {
			return 0, err
		}
		if revision != expected || dueAt > now.UnixMilli() {
			return 0, &VersionConflict{Revision: revision}
		}
		kind := "review"
		if dueAt == 0 {
			kind = "new"
		}

		_, err = tx.ExecContext(ctx, `INSERT INTO flashcard_undo(card_id, revision, actor, review_key,
			due_at, interval_days, again, recovering) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(card_id) DO UPDATE SET revision = excluded.revision, actor = excluded.actor,
				review_key = excluded.review_key, due_at = excluded.due_at, interval_days = excluded.interval_days,
				again = excluded.again, recovering = excluded.recovering`,
			id, revision+1, request.Actor, request.Key, dueAt, days, again, recovering)
		if err != nil {
			return 0, err
		}

		seconds := againSeconds
		if rating == "again" {
			if days > 0 {
				days = max(1, days/2)
			}
			recovering = false
		} else {
			seconds = rememberSeconds(days, again, recovering)
			recovering = again && days > 1
			if !recovering {
				days = seconds / daySeconds
			}
		}
		dueAt = now.Add(time.Duration(seconds) * time.Second).UnixMilli()
		_, err = tx.ExecContext(ctx, `INSERT INTO flashcard_progress(card_id, revision, due_at, interval_days, again, recovering)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(card_id) DO UPDATE SET revision = excluded.revision, due_at = excluded.due_at,
				interval_days = excluded.interval_days, again = excluded.again, recovering = excluded.recovering`,
			id, revision+1, dueAt, days, rating == "again", recovering)
		if err != nil {
			return 0, err
		}
		if zone != "" && request.Key != "" {
			err = writeFlashcardActivity(ctx, tx, request, activity, id, revision+1, kind, rating, zone, occurredAt, datedBySync)
		}
		return revision + 1, err
	})
}

func (u *Universe) UndoFlashcardReview(ctx context.Context, request Request, id, expected int64, reviewKey string) (int64, error) {
	revision, _, err := u.UndoFlashcardReviewWithActivity(ctx, request, id, expected, reviewKey, false)
	return revision, err
}

func (u *Universe) UndoFlashcardReviewWithActivity(ctx context.Context, request Request,
	id, expected int64, reviewKey string, activityUndo bool,
) (revision int64, deleted bool, err error) {
	if id < 1 || expected < 1 || reviewKey == "" {
		return 0, false, ErrInvalid
	}
	revision, err = u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		var revision, dueAt int64
		var days int
		var again, recovering bool
		var matches bool
		err := tx.QueryRowContext(ctx, `SELECT coalesce(p.revision, 0), u.card_id IS NOT NULL,
			coalesce(u.due_at, 0), coalesce(u.interval_days, 0), coalesce(u.again, 0), coalesce(u.recovering, 0)
			FROM flashcards f LEFT JOIN flashcard_progress p ON p.card_id = f.id
			LEFT JOIN flashcard_undo u ON u.card_id = f.id AND u.revision = p.revision AND u.actor = ? AND u.review_key = ?
			WHERE f.user_id = ? AND f.id = ?`, request.Actor, reviewKey, request.UserID, id).
			Scan(&revision, &matches, &dueAt, &days, &again, &recovering)
		if errors.Is(err, sql.ErrNoRows) {
			if activityUndo {
				undone, err := undoFlashcardActivity(ctx, tx, request, id, expected, reviewKey, false)
				if err != nil {
					return 0, err
				}
				if undone {
					return flashcardUndoneDeletedRevision, nil
				}
			}
			return 0, ErrMissing
		}
		if err != nil {
			return 0, err
		}
		if revision != expected || !matches {
			return 0, &VersionConflict{Revision: revision}
		}

		// Even undoing the first review advances the revision. A stale client
		// holding revision zero must never be able to rate the card again.
		_, err = tx.ExecContext(ctx, `UPDATE flashcard_progress
			SET revision = ?, due_at = ?, interval_days = ?, again = ?, recovering = ? WHERE card_id = ?`,
			revision+1, dueAt, days, again, recovering, id)
		if err != nil {
			return 0, err
		}
		_, err = tx.ExecContext(ctx, "DELETE FROM flashcard_undo WHERE card_id = ?", id)
		if err != nil {
			return 0, err
		}
		_, err = undoFlashcardActivity(ctx, tx, request, id, expected, reviewKey, false)
		return revision + 1, err
	})
	if err == nil && revision == flashcardUndoneDeletedRevision {
		return 0, true, nil
	}
	return revision, false, err
}

// AllDueFlashcards is SQLite's unlimited LIMIT, used to take a session snapshot.
const AllDueFlashcards = -1

func (u *Universe) StudyFlashcards(ctx context.Context, userID, deck string, limit int, current int64, now time.Time) (FlashcardStudy, error) {
	return u.studyFlashcards(ctx, userID, deck, limit, current, 0, false, now)
}

func (u *Universe) StudyFlashcard(ctx context.Context, userID, deck string, id int64, now time.Time) (FlashcardStudy, error) {
	if id < 1 {
		return FlashcardStudy{}, ErrInvalid
	}
	return u.studyFlashcards(ctx, userID, deck, 1, 0, id, false, now)
}

func (u *Universe) PracticeFlashcards(ctx context.Context, userID, deck string, limit int, now time.Time) (FlashcardStudy, error) {
	if limit < 1 {
		return FlashcardStudy{}, ErrInvalid
	}
	return u.studyFlashcards(ctx, userID, deck, limit, 0, 0, true, now)
}

func (u *Universe) studyFlashcards(ctx context.Context, userID, deck string, limit int, current, only int64, practice bool, now time.Time) (FlashcardStudy, error) {
	deck = strings.TrimSpace(deck)
	if len(deck) > 160 || limit < AllDueFlashcards || limit > 30 {
		return FlashcardStudy{}, ErrInvalid
	}
	var study FlashcardStudy
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		var err error
		study, err = u.readStudy(ctx, userID, deck, limit, current, only, practice, now.UTC())
		return err
	})
	return study, err
}

// Fetch all deck counts and the requested queue in one snapshot. New cards have
// no progress row or a restored schedule with due_at = 0. They follow reviews.
// The optional row with ID -1 reports whether the card on screen still exists
// in the same snapshot, even when it falls outside the bounded due queue.
const flashcardStudySQL = `
	WITH cards AS (
		SELECT f.id, f.deck, nullif(p.due_at, 0) AS due_at
		FROM flashcards f LEFT JOIN flashcard_progress p ON p.card_id = f.id
		WHERE f.user_id = ?
	), queue AS (
		SELECT id, deck, due_at, CASE WHEN ? THEN random() END AS draw FROM cards
		WHERE (? = '' OR deck = ?) AND (? = 0 OR id = ?)
			AND CASE WHEN ? THEN due_at IS NOT NULL ELSE (due_at IS NULL OR due_at <= ?) END
		ORDER BY draw, due_at IS NULL, due_at, id LIMIT ?
	), results AS (
		SELECT deck, count(*) AS total, count(CASE WHEN due_at IS NULL OR due_at <= ? THEN 1 END) AS due,
			count(*) - count(due_at) AS new_count, min(CASE WHEN due_at > ? THEN due_at END) AS next_due_at,
			NULL AS id, NULL AS due_at, NULL AS draw
		FROM cards GROUP BY deck
		UNION ALL
		SELECT deck, 0, 0, 0, NULL, id, due_at, draw FROM queue
		UNION ALL
		SELECT '', EXISTS(SELECT 1 FROM flashcards WHERE id = ? AND user_id = ?),
			0, 0, NULL, -1, NULL, NULL WHERE ? > 0
	)
	SELECT r.deck, r.total, r.due, r.new_count, r.next_due_at, coalesce(r.id, 0),
		coalesce(f.front, ''), coalesce(f.back, ''), coalesce(f.details, ''), r.due_at IS NULL,
		coalesce(p.revision, 0), coalesce(p.interval_days, 0), coalesce(p.again, 0), coalesce(p.recovering, 0)
	FROM results r LEFT JOIN flashcards f ON f.id = r.id
	LEFT JOIN flashcard_progress p ON p.card_id = r.id
	ORDER BY r.draw, r.due_at IS NULL, r.due_at, r.id, r.deck`

func (u *Universe) readStudy(ctx context.Context, userID, deck string, limit int, current, only int64, practice bool, now time.Time) (_ FlashcardStudy, err error) {
	ms := now.UnixMilli()
	rows, err := u.db.QueryContext(ctx, flashcardStudySQL, userID, practice, deck, deck, only, only, practice, ms, limit,
		ms, ms, current, userID, current)
	if err != nil {
		return FlashcardStudy{}, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	study := FlashcardStudy{Now: now, Decks: []FlashcardDeck{}, Items: make([]StudyCard, 0, max(0, limit))}
	for rows.Next() {
		var summary FlashcardDeck
		var next sql.NullInt64
		var card StudyCard
		var details string
		var days int
		var again, recovering bool
		if err := rows.Scan(&summary.Deck, &summary.Total, &summary.Due, &summary.NewCount, &next,
			&card.ID, &card.Front, &card.Back, &details, &card.New, &card.Revision, &days, &again, &recovering); err != nil {
			return FlashcardStudy{}, err
		}
		if card.ID == -1 {
			present := summary.Total == 1
			study.CurrentPresent = &present
			continue
		}
		if summary.Total > 0 {
			if next.Valid {
				due := time.UnixMilli(next.Int64).UTC()
				summary.NextDueAt = &due
			}
			study.Decks = append(study.Decks, summary)
			if deck == "" || deck == summary.Deck {
				study.Total += summary.Total
				study.Due += summary.Due
				study.NewCount += summary.NewCount
				if due := summary.NextDueAt; due != nil && (study.NextDueAt == nil || due.Before(*study.NextDueAt)) {
					study.NextDueAt = due
				}
			}
			continue
		}
		if err := json.Unmarshal([]byte(details), &card.FlashcardDetails); err != nil {
			return FlashcardStudy{}, err
		}
		card.Deck = summary.Deck
		card.RememberSeconds = rememberSeconds(days, again, recovering)
		card.AgainSeconds = againSeconds
		study.Items = append(study.Items, card)
	}
	return study, rows.Err()
}
