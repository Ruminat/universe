package main

import (
	"net/http"
	"slices"
	"strings"
	"time"
	"universe-api/internal/storage"
)

func (a *universeAPI) grantAgent(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Scopes   []string `json:"scopes"`
		Lifetime int64    `json:"lifetimeSeconds"`
		Audience string   `json:"audience"`
	}
	if err := decodeBody(w, r, 4096, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if len(body.Scopes) == 0 || len(body.Scopes) > 32 || body.Lifetime < 60 || body.Lifetime > int64((30*24*time.Hour).Seconds()) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if body.Audience == "" {
		body.Audience = "api"
	}
	if body.Audience != "api" && body.Audience != "mcp" {
		apiError(w, storage.ErrInvalid)
		return
	}
	slices.Sort(body.Scopes)
	if len(slices.Compact(slices.Clone(body.Scopes))) != len(body.Scopes) {
		apiError(w, storage.ErrInvalid)
		return
	}
	for _, scope := range body.Scopes {
		if scope == readScope && len(body.Scopes) == 1 && body.Audience == "mcp" {
			continue
		}
		if body.Audience == "mcp" && (scope == storage.FlashcardReadScope || scope == storage.FlashcardWriteScope) {
			continue
		}
		if scope == storage.PageReadScope || scope == storage.PageWriteScope {
			continue
		}
		verb, kind, _ := strings.Cut(scope, ":")
		if !storage.ContentKind(kind).Valid() || (verb != "read" && verb != "write" && verb != "history" && verb != "rollback") {
			apiError(w, storage.ErrInvalid)
			return
		}
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	// Derive the same random-looking credential on a lost-response retry;
	// storage retains only its SHA-256 hash and grant metadata.
	prefix := agentPrefix
	if body.Audience == "mcp" {
		prefix = mcpAgentPrefix
	}
	grant := "universe agent grant v2\x00" + request.UserID + "\x00" + body.Audience + "\x00" + request.Key
	if request.UserID == a.sessions.ownerID && body.Audience == "api" {
		// Keep retries of direct grants issued before the account migration valid.
		grant = "universe agent grant v1\x00" + request.Key
	}
	token := prefix + a.sessions.hash(grant)
	credential := storage.Agent{ID: randomToken()[:32], Scopes: body.Scopes, ExpiresAt: time.Now().Unix() + body.Lifetime}
	credential, err = a.db.GrantAgent(r.Context(), credential, body.Audience, token, request)
	if err != nil {
		apiError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusCreated)
	writeJSON(w, struct {
		storage.Agent
		Token string `json:"token"`
	}{credential, token})
}

func (a *universeAPI) revokeAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !hexToken(id, 32) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if err := a.db.RevokeAgent(r.Context(), principal(r).userID, id); err != nil {
		apiError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
