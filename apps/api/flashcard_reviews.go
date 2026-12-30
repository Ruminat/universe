package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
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
	if !validRevision(review.Revision) {
		return false
	}
	if review.Rating == "undo" {
		return *review.Revision > 0 && validID(review.ReviewKey) && len(review.ReviewKey) <= 128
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
	flashcardReview
}

type reviewReceipt struct {
	Key      string `json:"key"`
	Status   string `json:"status"`
	Revision *int64 `json:"revision,omitempty"`
}

func (a *universeAPI) reviewFlashcards(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Reviews []queuedReview `json:"reviews"`
	}
	if err := decodeBody(w, r, 16<<10, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if r.URL.RawQuery != "" || len(body.Reviews) == 0 || len(body.Reviews) > 25 {
		apiError(w, storage.ErrInvalid)
		return
	}
	seen := make(map[string]bool)
	for _, review := range body.Reviews {
		if review.ID < 1 || !review.valid() || !validID(review.Key) || len(review.Key) > 128 || seen[review.Key] {
			apiError(w, storage.ErrInvalid)
			return
		}
		seen[review.Key] = true
	}

	user := principal(r)
	results := make([]reviewReceipt, 0, len(body.Reviews))
	for _, review := range body.Reviews {
		receipt, err := a.saveQueuedReview(r.Context(), user, review)
		if err != nil {
			apiError(w, err)
			return
		}
		results = append(results, receipt)
	}
	writeJSON(w, results)
}

func (a *universeAPI) saveQueuedReview(ctx context.Context, user apiPrincipal, review queuedReview) (reviewReceipt, error) {
	// A lost acknowledgement can move an operation between single and batch
	// requests. Match the body and path of the web client's single POST.
	data, err := json.Marshal(review.flashcardReview)
	if err != nil {
		return reviewReceipt{}, err
	}
	path := "/flashcards/" + strconv.FormatInt(review.ID, 10) + "/review"
	request := storage.Request{
		UserID: user.userID, Actor: user.actor, Key: review.Key,
		Fingerprint: mutationFingerprint(http.MethodPost, path, data),
	}
	revision, err := a.applyReview(ctx, request, review.ID, review.flashcardReview)
	var conflict *storage.VersionConflict
	switch {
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
