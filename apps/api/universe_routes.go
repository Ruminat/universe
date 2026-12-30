package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"
	"universe-api/internal/storage"
)

type cursor struct {
	Kind  storage.ContentKind `json:"kind"`
	Order int                 `json:"sortOrder"`
	ID    string              `json:"id"`
}

type contentRecord struct {
	Kind      storage.ContentKind `json:"kind"`
	ID        string              `json:"id"`
	SortOrder int                 `json:"sortOrder"`
	Body      json.RawMessage     `json:"body"`
	Revision  int64               `json:"revision"`
	Version   string              `json:"version,omitempty"`
}

type contentFilter struct {
	Kind   storage.ContentKind `json:"kind"`
	Query  string              `json:"q"`
	Cursor string              `json:"cursor"`
	TripID string              `json:"tripId"`
	Limit  string              `json:"-"`
}

func (a *universeAPI) contentSummary(w http.ResponseWriter, r *http.Request) {
	since := r.URL.Query().Get("since")
	if len(since) > 1024 {
		apiError(w, storage.ErrInvalid)
		return
	}
	summary, err := a.db.ContentSummarySince(r.Context(), principal(r).userID, since)
	if err != nil {
		apiError(w, err)
		return
	}
	response := struct {
		Version         string                                              `json:"version"`
		Unchanged       bool                                                `json:"unchanged,omitempty"`
		Capabilities    map[string]bool                                     `json:"capabilities"`
		Kinds           *map[storage.ContentKind]storage.ContentKindSummary `json:"kinds,omitempty"`
		Navigation      *storage.SpaceNavigation                            `json:"navigation,omitempty"`
		HasFlashcards   bool                                                `json:"hasFlashcards,omitempty"`
		HasPrivateCards bool                                                `json:"hasPrivateCards,omitempty"`
	}{
		Version: summary.Version, Unchanged: summary.Version == since,
		Capabilities: map[string]bool{"phrasebook": storage.PhrasebookEnabled},
	}
	if !response.Unchanged {
		response.Kinds = &summary.Kinds
		response.Navigation = &summary.Navigation
		response.HasFlashcards = summary.HasFlashcards
		response.HasPrivateCards = summary.HasPrivateCards
	}
	writeJSON(w, response)
}

func (a *universeAPI) listContent(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	a.browseContent(w, r, contentFilter{
		Kind: storage.ContentKind(r.PathValue("kind")), Cursor: params.Get("cursor"), TripID: params.Get("tripId"), Limit: params.Get("limit"),
	}, false)
}

func (a *universeAPI) searchContent(w http.ResponseWriter, r *http.Request) {
	var body struct {
		contentFilter
		Limit int `json:"limit"`
	}
	if err := decodeBody(w, r, 4096, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if body.Limit != 0 {
		body.contentFilter.Limit = strconv.Itoa(body.Limit)
	}
	a.browseContent(w, r, body.contentFilter, true)
}

func (a *universeAPI) browseContent(w http.ResponseWriter, r *http.Request, filter contentFilter, search bool) {
	kind := filter.Kind
	query := strings.ToLower(strings.TrimSpace(filter.Query))

	c := cursor{Order: -1}
	after := filter.Cursor
	trip := filter.TripID
	limit, err := boundedNumber(filter.Limit, 20, 1, 50)
	if err != nil || (!kind.Valid() && (!search || kind != "")) || len(after) > 1024 ||
		(search && (query == "" || len(query) > 200)) || (!search && query != "") ||
		(trip != "" && (kind != storage.Event || !validID(trip))) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if after != "" {
		data, err := base64.RawURLEncoding.DecodeString(after)
		if err != nil || decodeObject(data, &c) != nil || !c.Kind.Valid() || (kind != "" && c.Kind != kind) || !validID(c.ID) || c.Order < 0 {
			apiError(w, storage.ErrInvalid)
			return
		}
	}
	if kind == "" {
		if principal(r).agent.ID != "" {
			apiStatus(w, http.StatusForbidden)
			return
		}
	} else if !a.authorize(w, r, "read", string(kind)) {
		return
	}
	items, err := a.db.Browse(r.Context(), principal(r).userID, storage.ContentPage{
		Kind: kind, AfterKind: c.Kind, AfterOrder: c.Order, AfterID: c.ID, Query: query, TripID: trip, Limit: int(limit) + 1,
	})
	if err != nil {
		apiError(w, err)
		return
	}
	page := struct {
		Items []contentRecord `json:"items"`
		Next  string          `json:"nextCursor,omitempty"`
	}{Items: make([]contentRecord, 0, min(int(limit), len(items)))}
	for _, item := range items[:min(int(limit), len(items))] {
		page.Items = append(page.Items, contentRecord(item))
	}
	if len(items) > int(limit) {
		last := page.Items[len(page.Items)-1]
		data, err := json.Marshal(cursor{last.Kind, last.SortOrder, last.ID})
		if err != nil {
			apiError(w, err)
			return
		}
		page.Next = base64.RawURLEncoding.EncodeToString(data)
	}
	writeJSON(w, page)
}

func (a *universeAPI) lookupContent(w http.ResponseWriter, r *http.Request) {
	kind := storage.ContentKind(r.PathValue("kind"))
	var input struct {
		IDs []string `json:"ids"`
	}
	if err := decodeBody(w, r, maxBody, &input, true); err != nil {
		apiError(w, err)
		return
	}
	if !kind.Valid() || len(input.IDs) == 0 || len(input.IDs) > 50 {
		apiError(w, storage.ErrInvalid)
		return
	}
	for _, id := range input.IDs {
		if id == "" || utf8.RuneCountInString(id) > 200 {
			apiError(w, storage.ErrInvalid)
			return
		}
	}
	items, err := a.db.LookupContent(r.Context(), principal(r).userID, kind, input.IDs)
	if err != nil {
		apiError(w, err)
		return
	}
	records := make([]contentRecord, len(items))
	for i, item := range items {
		records[i] = contentRecord(item)
	}
	writeJSON(w, struct {
		Items []contentRecord `json:"items"`
	}{records})
}

func (a *universeAPI) getContent(w http.ResponseWriter, r *http.Request) {
	kind, id := storage.ContentKind(r.PathValue("kind")), r.PathValue("id")
	if !kind.Valid() || !validID(id) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if !a.authorize(w, r, "read", string(kind)) {
		return
	}
	item, err := a.db.ContentItem(r.Context(), principal(r).userID, kind, id)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, contentRecord(item))
}

func (a *universeAPI) patchContent(w http.ResponseWriter, r *http.Request) {
	kind, id := storage.ContentKind(r.PathValue("kind")), r.PathValue("id")
	if !kind.Valid() || !validID(id) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if !a.authorize(w, r, "write", string(kind)) {
		return
	}
	patch, err := contentPatch(w, r)
	if err != nil {
		apiError(w, err)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	edit, err := typedContentEdit(kind, id, patch.Fields)
	if err != nil {
		apiError(w, err)
		return
	}
	a.saveContent(w, r, request, kind, id, *patch.Revision, patch.SortOrder, edit)
}

func (a *universeAPI) saveContent(w http.ResponseWriter, r *http.Request, request storage.Request, kind storage.ContentKind, id string, revision int64, order *int, edit contentEdit) {
	rev, err := a.db.ChangeContent(r.Context(), request, kind, id, revision, order, edit)
	if err != nil {
		apiError(w, err)
		return
	}
	writeRevision(w, rev)
}
