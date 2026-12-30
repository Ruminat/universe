package main

import (
	"net/http"
	"strings"
	"universe-api/internal/storage"
)

func (a *universeAPI) documentAlias(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Key string `json:"key"`
	}
	if err := decodeBody(w, r, 4096, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if len(body.Key) == 0 || len(body.Key) > 1024 {
		apiError(w, storage.ErrInvalid)
		return
	}
	if !a.authorize(w, r, "read", "document") {
		return
	}
	id, err := a.db.DocumentID(r.Context(), principal(r).userID, body.Key)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]string{"id": id})
}

func (a *universeAPI) documentSource(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "document") {
		return
	}
	source, err := a.db.DocumentSource(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]string{"source": source})
}

func (a *universeAPI) inlineSources(w http.ResponseWriter, r *http.Request) {
	after := r.URL.Query().Get("after")
	limit, err := boundedNumber(r.URL.Query().Get("limit"), 20, 1, 50)
	if err != nil || len(after) > 1024 || (after != "" && !validInlinePath(after)) {
		apiError(w, storage.ErrInvalid)
		return
	}
	items, err := a.db.InlineSources(r.Context(), principal(r).userID, after, int(limit)+1)
	if err != nil {
		apiError(w, err)
		return
	}
	page := struct {
		Items []string `json:"items"`
		Next  string   `json:"nextAfter,omitempty"`
	}{Items: items}
	if len(items) > int(limit) {
		page.Items = items[:limit]
		page.Next = page.Items[len(page.Items)-1]
	}
	writeJSON(w, page)
}

func (a *universeAPI) inlineSource(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Path string `json:"path"`
	}
	if err := decodeBody(w, r, 4096, &input, true); err != nil {
		apiError(w, err)
		return
	}
	if !validInlinePath(input.Path) {
		apiError(w, storage.ErrInvalid)
		return
	}
	value, err := a.db.InlineSource(r.Context(), principal(r).userID, input.Path)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]string{"path": input.Path, "text": value})
}

func validInlinePath(path string) bool {
	return strings.HasPrefix(path, "inline/") && validRelativePath(path)
}
