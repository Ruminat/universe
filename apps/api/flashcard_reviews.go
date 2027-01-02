package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"
	"universe-api/internal/storage"
)

type flashcardReview struct {
	Revision  *int64 `json:"revision"`
	Rating    string `json:"rating"`
	ReviewKey string `json:"reviewKey,omitempty"`
}

func (review flashcardReview) valid() bool {
	return review.validForMode(false)
}

func (review flashcardReview) validForMode(practice bool) bool {
	if !validRevision(review.Revision) {
		return false
	}
	if review.Rating == "undo" {
		return (practice || *review.Revision > 0) && validID(review.ReviewKey) && len(review.ReviewKey) <= 128
	}
	return review.ReviewKey == "" && (review.Rating == "again" || review.Rating == "remember")
}

func (a *universeAPI) applyReview(ctx context.Context, request storage.Request, id int64, review flashcardReview) (int64, error) {
	if review.Rating == "undo" {
		return a.db.UndoFlashcardReview(ctx, request, id, *review.Revision, review.ReviewKey)
	}
	return a.db.ReviewFlashcard(ctx, request, id, *review.Revision, review.Rating, time.Now())
}

func (a *universeAPI) reviewFlashcard(w http.ResponseWriter, r *http.Request) {
	var review flashcardReview
	if err := decodeBody(w, r, 4096, &review, true); err != nil {
		apiError(w, err)
		return
	}
	id, err := boundedNumber(r.PathValue("id"), 0, 1, 1<<63-1)
	if err != nil || !review.valid() {
		apiError(w, storage.ErrInvalid)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	rev, err := a.applyReview(r.Context(), request, id, review)
	if err != nil {
		apiError(w, err)
		return
	}
	writeRevision(w, rev)
}

type queuedReview struct {
	ID  int64  `json:"id"`
	Key string `json:"key"`
	queuedReviewBody
}

type queuedReviewBody struct {
	flashcardReview
	Mode         *string `json:"mode,omitempty"`
	AnsweredAt   *string `json:"answeredAt,omitempty"`
	Round        *string `json:"round,omitempty"`
	RoundSize    *int    `json:"roundSize,omitempty"`
	ActivityUndo *bool   `json:"activityUndo,omitempty"`
}

var flashcardActivityRoundID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (review queuedReviewBody) valid() bool {
	practice := review.Mode != nil
	if practice && *review.Mode != "practice" || !review.validForMode(practice) {
		return false
	}
	if review.Rating == "undo" {
		return review.AnsweredAt == nil && review.Round == nil && review.RoundSize == nil &&
			(review.ActivityUndo == nil || *review.ActivityUndo && !practice)
	}
	return review.ActivityUndo == nil &&
		(review.Round == nil || flashcardActivityRoundID.MatchString(*review.Round)) &&
		(review.RoundSize == nil || *review.RoundSize > 0 && review.Round != nil)
}

type reviewReceipt struct {
	Key      string `json:"key"`
	Status   string `json:"status"`
	Revision *int64 `json:"revision,omitempty"`
}

func (a *universeAPI) reviewFlashcards(w http.ResponseWriter, r *http.Request) {
	receivedAt := time.Now()
	var body struct {
		Reviews            []queuedReview `json:"reviews"`
		SentAt             string         `json:"sentAt"`
		ClockUncertainKeys []string       `json:"clockUncertainKeys"`
	}
	if err := decodeBody(w, r, 16<<10, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if r.URL.RawQuery != "" || len(body.Reviews) == 0 || len(body.Reviews) > 25 {
		apiError(w, storage.ErrInvalid)
		return
	}
	seen := make(map[string]bool, len(body.Reviews))
	for _, review := range body.Reviews {
		if _, duplicate := seen[review.Key]; duplicate || review.ID < 1 || !review.valid() || !validID(review.Key) || len(review.Key) > 128 {
			apiError(w, storage.ErrInvalid)
			return
		}
		seen[review.Key] = review.AnsweredAt != nil
	}
	clockUncertain := make(map[string]bool, len(body.ClockUncertainKeys))
	for _, key := range body.ClockUncertainKeys {
		if !seen[key] || clockUncertain[key] {
			apiError(w, storage.ErrInvalid)
			return
		}
		clockUncertain[key] = true
	}
	sentAt := flashcardActivityTimestamp(body.SentAt)

	user := principal(r)
	results := make([]reviewReceipt, 0, len(body.Reviews))
	for _, review := range body.Reviews {
		activity := storage.FlashcardActivityReview{
			ReceivedAt: receivedAt, SentAt: sentAt, ClockUncertain: clockUncertain[review.Key], RoundSize: review.RoundSize,
		}
		if review.AnsweredAt != nil {
			activity.AnsweredAt = flashcardActivityTimestamp(*review.AnsweredAt)
		}
		if review.Round != nil {
			activity.Round = *review.Round
		}
		receipt, err := a.saveQueuedReview(r.Context(), user, review, activity)
		if err != nil {
			apiError(w, err)
			return
		}
		results = append(results, receipt)
	}
	writeJSON(w, results)
}

func (a *universeAPI) saveQueuedReview(ctx context.Context, user apiPrincipal,
	review queuedReview, activity storage.FlashcardActivityReview,
) (reviewReceipt, error) {
	// A lost acknowledgement can move an operation between single and batch
	// requests. Match the body and path of the web client's single POST.
	data, err := json.Marshal(review.queuedReviewBody)
	if err != nil {
		return reviewReceipt{}, err
	}
	path := "/flashcards/" + strconv.FormatInt(review.ID, 10) + "/review"
	request := storage.Request{
		UserID: user.userID, Actor: user.actor, Key: review.Key,
		Fingerprint: mutationFingerprint(http.MethodPost, path, data),
	}
	var revision int64
	var deleted bool
	switch {
	case review.Rating == "undo" && review.Mode != nil:
		revision, deleted, err = a.db.UndoFlashcardPractice(ctx, request, review.ID, review.ReviewKey)
	case review.Rating == "undo":
		revision, deleted, err = a.db.UndoFlashcardReviewWithActivity(ctx, request, review.ID, *review.Revision, review.ReviewKey, review.ActivityUndo != nil)
	case review.Mode != nil:
		revision, err = a.db.RecordFlashcardPractice(ctx, request, review.ID, review.Rating, activity)
	default:
		revision, err = a.db.ReviewFlashcardWithActivity(ctx, request, review.ID, *review.Revision, review.Rating, time.Now(), activity)
	}
	var conflict *storage.VersionConflict
	switch {
	case err == nil && deleted:
		return reviewReceipt{Key: review.Key, Status: "undone-deleted"}, nil
	case err == nil:
		return reviewReceipt{review.Key, "saved", &revision}, nil
	case errors.As(err, &conflict):
		return reviewReceipt{review.Key, "conflict", &conflict.Revision}, nil
	case errors.Is(err, storage.ErrMissing):
		return reviewReceipt{Key: review.Key, Status: "missing"}, nil
	default:
		return reviewReceipt{}, err
	}
}

func flashcardActivityTimestamp(value string) time.Time {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		// An unavailable device timestamp falls back to the server receipt time.
		return time.Time{}
	}
	return parsed
}
