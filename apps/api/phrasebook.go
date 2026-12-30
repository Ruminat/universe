package main

import (
	"encoding/json"
	"net/http"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

func (a *universeAPI) phrasebookPhrase(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "phrasebook") {
		return
	}
	var patch struct {
		Revision *int64 `json:"revision"`
		contentfields.PhraseChange
	}
	if err := decodeBody(w, r, maxBody, &patch, true); err != nil {
		apiError(w, err)
		return
	}
	id := r.PathValue("id")
	if !validRevision(patch.Revision) || !validID(id) {
		apiError(w, storage.ErrInvalid)
		return
	}
	req, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	a.saveContent(w, r, req, storage.Phrasebook, "phrasebook", *patch.Revision, nil, func(current json.RawMessage) (json.RawMessage, error) {
		return storage.EditPhrase(current, id, patch.PhraseChange)
	})
}

func (a *universeAPI) getPhrasebookLanguage(w http.ResponseWriter, r *http.Request) {
	p, err := a.db.PhrasebookPreference(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, p)
}

func (a *universeAPI) selectPhrasebookLanguage(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Revision   *int64 `json:"revision"`
		LanguageID string `json:"languageId"`
	}
	if err := decodeBody(w, r, 4096, &p, true); err != nil {
		apiError(w, err)
		return
	}
	if !validRevision(p.Revision) || !validID(p.LanguageID) {
		apiError(w, storage.ErrInvalid)
		return
	}
	req, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	rev, err := a.db.SelectPhrasebookLanguage(r.Context(), req, *p.Revision, p.LanguageID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeRevision(w, rev)
}
