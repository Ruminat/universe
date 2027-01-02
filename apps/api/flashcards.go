package main

import (
	"net/http"
	"time"
	"universe-api/internal/storage"
)

func (a *universeAPI) listFlashcards(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	after, errAfter := boundedNumber(query.Get("after"), 0, 0, 1<<63-1)
	limit, errLimit := boundedNumber(query.Get("limit"), 12, 1, 30)
	if errAfter != nil || errLimit != nil {
		apiError(w, storage.ErrInvalid)
		return
	}
	page, err := a.db.SearchFlashcards(r.Context(), principal(r).userID,
		storage.FlashcardQuery{Deck: query.Get("deck"), After: after, Limit: int(limit)}, query.Get("q"))
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) studyFlashcards(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	var limit int64 = storage.AllDueFlashcards
	var err error
	if query.Get("limit") != "all" {
		limit, err = boundedNumber(query.Get("limit"), 12, 0, 30)
	}
	current, currentErr := boundedNumber(query.Get("current"), 0, 1, 1<<63-1)
	only, onlyErr := boundedNumber(query.Get("only"), 0, 1, 1<<63-1)
	mode := query.Get("mode")
	if err != nil || currentErr != nil || onlyErr != nil ||
		(mode != "" && (mode != "practice" || current != 0 || only != 0)) {
		apiError(w, storage.ErrInvalid)
		return
	}
	userID, deck, now := principal(r).userID, query.Get("deck"), time.Now()
	var page storage.FlashcardStudy
	if mode == "practice" {
		page, err = a.db.PracticeFlashcards(r.Context(), userID, deck, int(limit), now)
	} else if only > 0 {
		page, err = a.db.StudyFlashcard(r.Context(), userID, deck, only, now)
	} else {
		page, err = a.db.StudyFlashcards(r.Context(), userID, deck, int(limit), current, now)
	}
	if err != nil {
		apiError(w, err)
		return
	}
	if !a.flashcardActivityAllowed(principal(r)) {
		writeJSON(w, page)
		return
	}
	started, err := a.db.FlashcardActivityStarted(r.Context(), userID)
	if err != nil {
		// Availability of the diary does not block the study queue.
		writeJSON(w, page)
		return
	}
	writeJSON(w, struct {
		storage.FlashcardStudy
		Activity map[string]bool `json:"activity"`
	}{FlashcardStudy: page, Activity: map[string]bool{"started": started}})
}

func (a *universeAPI) deleteFlashcard(w http.ResponseWriter, r *http.Request) {
	id, err := boundedNumber(r.PathValue("id"), 0, 1, 1<<63-1)
	if err != nil {
		apiError(w, storage.ErrInvalid)
		return
	}
	if err := a.db.DeleteFlashcard(r.Context(), principal(r).userID, id); err != nil {
		apiError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *universeAPI) listAgentFlashcards(w http.ResponseWriter, r *http.Request) {
	if !principal(r).mcp {
		apiStatus(w, http.StatusForbidden)
		return
	}
	if !a.authorize(w, r, "read", "flashcard") {
		return
	}
	var query storage.FlashcardQuery
	if err := decodeBody(w, r, 16<<10, &query, true); err != nil {
		apiError(w, err)
		return
	}
	a.sendFlashcards(w, r, query)
}

func (a *universeAPI) sendFlashcards(w http.ResponseWriter, r *http.Request, query storage.FlashcardQuery) {
	page, err := a.db.Flashcards(r.Context(), principal(r).userID, query)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) flashcardImage(w http.ResponseWriter, r *http.Request) {
	id, err := boundedNumber(r.PathValue("id"), 0, 1, 1<<63-1)
	if err != nil {
		apiError(w, err)
		return
	}
	data, err := a.db.FlashcardImage(r.Context(), principal(r).userID, id)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Type   string `json:"type"`
		Base64 []byte `json:"base64"`
	}{http.DetectContentType(data), data})
}

func (a *universeAPI) createFlashcard(w http.ResponseWriter, r *http.Request) {
	if !principal(r).mcp {
		apiStatus(w, http.StatusForbidden)
		return
	}
	if !a.authorize(w, r, "write", "flashcard") {
		return
	}
	var draft storage.FlashcardDraft
	if err := decodeBody(w, r, 256<<10, &draft, true); err != nil {
		apiError(w, err)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	id, err := a.db.CreateFlashcard(r.Context(), request, draft)
	if err != nil {
		apiError(w, err)
		return
	}
	// MCP mutations use a positive receipt number for replay, here the new card ID.
	writeRevision(w, id)
}

func (a *universeAPI) importFlashcards(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Cards []storage.FlashcardImportItem `json:"cards"`
	}
	if err := decodeBody(w, r, 256<<10, &body, true); err != nil {
		apiError(w, err)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	created, err := a.db.ImportFlashcards(r.Context(), request, body.Cards)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Created int `json:"created"`
		Skipped int `json:"skipped"`
	}{int(created), len(body.Cards) - int(created)})
}

func (a *universeAPI) enableFlashcardsPage(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		apiError(w, storage.ErrInvalid)
		return
	}
	created, err := a.db.EnableFlashcardsPage(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Created       bool `json:"created"`
		HasFlashcards bool `json:"hasFlashcards"`
	}{Created: created, HasFlashcards: true})
}
