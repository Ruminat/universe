package main

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode"
	"universe-api/internal/storage"
)

func (a *universeAPI) flashcardActivityAllowed(p apiPrincipal) bool {
	if a.flashcardActivity == "*" {
		return true
	}
	for _, email := range strings.FieldsFunc(a.flashcardActivity, func(r rune) bool {
		return r == ',' || unicode.IsSpace(r)
	}) {
		if p.email != "" && strings.EqualFold(p.email, email) {
			return true
		}
	}
	return false
}

func (a *universeAPI) getFlashcardActivity(w http.ResponseWriter, r *http.Request) {
	p := principal(r)
	if !a.flashcardActivityAllowed(p) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	query := r.URL.Query()
	values := query["round"]
	if len(values) > 1 || (len(values) == 1 && !flashcardActivityRoundID.MatchString(values[0])) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if months := query["month"]; len(months) > 0 {
		if len(months) > 1 || len(values) > 0 {
			apiError(w, storage.ErrInvalid)
			return
		}
		a.getFlashcardActivityMonth(w, r, p.userID, months[0])
		return
	}
	result, err := a.db.FlashcardActivity(r.Context(), p.userID, query.Get("round"), time.Now())
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, result)
}

func (a *universeAPI) getFlashcardActivityMonth(w http.ResponseWriter, r *http.Request, userID, month string) {
	result, err := a.db.FlashcardActivityMonth(r.Context(), userID, month, time.Now())
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Started bool `json:"started"`
		*storage.FlashcardActivityMonth
	}{result != nil, result})
}

func (a *universeAPI) setFlashcardActivityZone(w http.ResponseWriter, r *http.Request) {
	if !a.flashcardActivityAllowed(principal(r)) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	var body struct {
		Revision *int64 `json:"revision"`
		TimeZone string `json:"timeZone"`
	}
	if err := decodeBody(w, r, 1024, &body, true); err != nil {
		apiError(w, err)
		return
	}
	request, err := mutationRequest(r)
	if err != nil || !validRevision(body.Revision) {
		apiError(w, storage.ErrInvalid)
		return
	}
	revision, err := a.db.SetFlashcardActivityZone(r.Context(), request, *body.Revision, body.TimeZone, time.Now())
	var mismatch *storage.FlashcardActivityZoneDateMismatch
	switch {
	case errors.As(err, &mismatch):
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusConflict)
		writeJSON(w, struct {
			Error         string     `json:"error"`
			CurrentDate   string     `json:"currentDate"`
			RequestedDate string     `json:"requestedDate"`
			NextAllowedAt *time.Time `json:"nextAllowedAt"`
		}{mismatch.Error(), mismatch.CurrentDate, mismatch.RequestedDate, mismatch.NextAllowedAt})
	case err != nil:
		apiError(w, err)
	default:
		writeRevision(w, revision)
	}
}
