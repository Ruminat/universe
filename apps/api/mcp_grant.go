package main

import (
	"crypto/hmac"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"universe-api/internal/storage"
)

const (
	mcpAgentPrefix  = "uvm_"
	delegatedPrefix = "uvd_"
)

func fromLoopback(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	return err == nil && net.ParseIP(host).IsLoopback()
}

func (a *universeAPI) mcpGrant(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	if !fromLoopback(r) || r.Header.Get("Origin") != "" || r.Header.Get("Cookie") != "" {
		apiStatus(w, http.StatusForbidden)
		return
	}
	if !a.agentEntryRate.allow("mcp-grant", 600) {
		throttled(w)
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "+mcpAgentPrefix)
	if !ok || len(r.Header.Values("Authorization")) != 1 || !hexToken(token, 64) {
		apiStatus(w, http.StatusUnauthorized)
		return
	}
	grant, err := a.db.AuthenticateAgent(r.Context(), mcpAgentPrefix+token, "mcp")
	if err != nil {
		apiError(w, err)
		return
	}
	delegation := ""
	if scope := r.URL.Query().Get("scope"); scope != "" {
		if !slices.Contains(grant.Scopes, scope) {
			apiStatus(w, http.StatusForbidden)
			return
		}
		expiry := min(grant.ExpiresAt, time.Now().Add(30*time.Second).Unix())
		payload := grant.ID + "." + strconv.FormatInt(expiry, 10) + "." + scope
		delegation = delegatedPrefix + payload + "." + a.sessions.hash("universe mcp delegation v1\x00"+payload)
	}
	writeJSON(w, struct {
		storage.Agent
		Delegation string `json:"delegation,omitempty"`
	}{grant, delegation})
}

func (a *universeAPI) internalAgent(r *http.Request, token string) (storage.Agent, error) {
	if secret, ok := strings.CutPrefix(token, agentPrefix); ok && hexToken(secret, 64) {
		return a.db.AuthenticateAgent(r.Context(), token, "api")
	}
	if !fromLoopback(r) || !strings.HasPrefix(token, delegatedPrefix) || len(token) > 180 {
		return storage.Agent{}, storage.ErrRevoked
	}
	parts := strings.SplitN(token[len(delegatedPrefix):], ".", 4)
	if len(parts) != 4 {
		return storage.Agent{}, storage.ErrRevoked
	}
	id, expiryText, scope, signature := parts[0], parts[1], parts[2], parts[3]
	payload := strings.Join(parts[:3], ".")
	expiry, err := strconv.ParseInt(expiryText, 10, 64)
	if err != nil || scope == "" || !hexToken(id, 32) || expiry <= time.Now().Unix() ||
		!hmac.Equal([]byte(signature), []byte(a.sessions.hash("universe mcp delegation v1\x00"+payload))) {
		return storage.Agent{}, storage.ErrRevoked
	}
	grant, err := a.db.DelegatedAgent(r.Context(), id)
	if err != nil {
		return storage.Agent{}, err
	}
	if !slices.Contains(grant.Scopes, scope) {
		return storage.Agent{}, storage.ErrRevoked
	}
	grant.Scopes = []string{scope}
	return grant, nil
}
