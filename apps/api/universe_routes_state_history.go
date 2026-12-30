package main

import (
	"net/http"
	"universe-api/internal/statekey"
	"universe-api/internal/storage"
)

func (a *universeAPI) getState(w http.ResponseWriter, r *http.Request) {
	state, err := a.db.ReadState(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, state)
}

type statePatch struct {
	Revision *int64
	Values   map[string]bool
}

func decodeStatePatch(w http.ResponseWriter, r *http.Request, v1 bool) (statePatch, error) {
	var out statePatch
	var values map[string]*bool
	if v1 {
		var input struct {
			Revision *int64           `json:"revision"`
			Values   map[string]*bool `json:"values"`
		}
		if err := decodeBody(w, r, maxBody, &input, true); err != nil {
			return out, err
		}
		if !validRevision(input.Revision) {
			return out, storage.ErrInvalid
		}
		out.Revision, values = input.Revision, input.Values
	} else if err := decodeBody(w, r, maxBody, &values, false); err != nil {
		return out, err
	}
	if values == nil || len(values) > statekey.MaxCount {
		return out, storage.ErrInvalid
	}
	out.Values = make(map[string]bool, len(values))
	for key, value := range values {
		if value == nil || !statekey.Valid(key) {
			return out, storage.ErrInvalid
		}
		out.Values[key] = *value
	}
	return out, nil
}

func (a *universeAPI) patchState(w http.ResponseWriter, r *http.Request) {
	patch, err := decodeStatePatch(w, r, true)
	if err != nil {
		apiError(w, err)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	rev, err := a.db.ChangeState(r.Context(), request, patch.Revision, patch.Values)
	if err != nil {
		apiError(w, err)
		return
	}
	writeRevision(w, rev)
}

func historyEntity(r *http.Request) (kind, id string, valid bool) {
	kind, id = r.PathValue("kind"), r.PathValue("id")
	if kind == "" {
		return "state", id, statekey.Valid(id)
	}
	return kind, id, storage.ContentKind(kind).Valid() && validID(id)
}

func (a *universeAPI) history(w http.ResponseWriter, r *http.Request) {
	kind, id, valid := historyEntity(r)
	limit, err1 := boundedNumber(r.URL.Query().Get("limit"), 20, 1, 100)
	before, err2 := boundedNumber(r.URL.Query().Get("before"), 0, 1, 1<<63-1)
	if !valid || err1 != nil || err2 != nil {
		apiError(w, storage.ErrInvalid)
		return
	}
	if !a.authorize(w, r, "history", kind) {
		return
	}
	entries, err := a.db.History(r.Context(), principal(r).userID, kind, id, before, limit+1)
	if err != nil {
		apiError(w, err)
		return
	}
	page := struct {
		Items []storage.HistoryEntry `json:"items"`
		Next  int64                  `json:"nextBefore,omitempty"`
	}{Items: entries}
	if len(entries) > int(limit) {
		page.Items = entries[:limit]
		page.Next = page.Items[len(page.Items)-1].Revision
	}
	writeJSON(w, page)
}

func (a *universeAPI) rollback(w http.ResponseWriter, r *http.Request) {
	kind, id, valid := historyEntity(r)
	if !valid {
		apiError(w, storage.ErrInvalid)
		return
	}
	if !a.authorize(w, r, "rollback", kind) {
		return
	}
	var body struct {
		Revision *int64 `json:"revision"`
		Target   *int64 `json:"targetRevision"`
	}
	if err := decodeBody(w, r, maxBody, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if !validRevision(body.Revision) || !validRevision(body.Target) || *body.Revision == 0 || *body.Target >= *body.Revision {
		apiError(w, storage.ErrInvalid)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	rev, err := a.db.Rollback(r.Context(), request, kind, id, *body.Revision, *body.Target)
	if err != nil {
		apiError(w, err)
		return
	}
	writeRevision(w, rev)
}
