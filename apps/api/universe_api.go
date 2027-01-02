package main

import (
	"bytes"
	"context"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	"universe-api/internal/storage"
)

const agentPrefix = "uva_"

type apiContextKey struct{}

type apiPrincipal struct {
	actor  string
	userID string
	email  string
	agent  storage.Agent
	mcp    bool
}

type universeAPI struct {
	db                                  *storage.Universe
	sessions                            *sessionAuth
	userRate, agentEntryRate, agentRate requestLimiter
	flashcardActivity                   string
}

func registerUniverseAPI(mux *http.ServeMux, db *storage.Universe, sessions *sessionAuth, vaultKey cipher.AEAD) {
	api := &universeAPI{db: db, sessions: sessions, flashcardActivity: strings.TrimSpace(os.Getenv("UNIVERSE_FLASHCARD_ACTIVITY"))}
	mux.HandleFunc("GET /internal/v1/mcp-grant", requestTimeout(api.mcpGrant, 5*time.Second))
	mux.Handle("/api/state", api.authenticate(false, make(chan struct{}, 8), databaseState(db)))
	for _, cfg := range []struct {
		prefix string
		agent  bool
	}{{"/api/v1", false}, {"/internal/v1", true}} {
		routes := http.NewServeMux()
		routes.HandleFunc("GET /content/{kind}", api.listContent)
		routes.HandleFunc("GET /content/{kind}/{id}", api.getContent)
		routes.HandleFunc("PATCH /content/{kind}/{id}", api.patchContent)
		routes.HandleFunc("GET /content/{kind}/{id}/history", api.history)
		routes.HandleFunc("POST /content/{kind}/{id}/rollback", api.rollback)
		routes.HandleFunc("GET /content/medicine/medicine/records", api.medicalRecords)
		routes.HandleFunc("PATCH /content/medicine/medicine/records/{id}", api.patchMedicalRecord)
		routes.HandleFunc("POST /document-alias", api.documentAlias)
		routes.HandleFunc("GET /document-source", api.documentSource)
		routes.HandleFunc("POST /search", api.searchContent)
		if storage.PhrasebookEnabled {
			routes.HandleFunc("PATCH /content/phrasebook/phrasebook/phrases/{id}", api.phrasebookPhrase)
			if !cfg.agent {
				routes.HandleFunc("GET /preferences/phrasebook-language", api.getPhrasebookLanguage)
				routes.HandleFunc("PATCH /preferences/phrasebook-language", api.selectPhrasebookLanguage)
			}
		}
		if cfg.agent {
			api.registerReader(routes)
			routes.HandleFunc("POST /flashcards", api.createFlashcard)
			routes.HandleFunc("POST /flashcards/list", api.listAgentFlashcards)
		}
		routes.HandleFunc("GET /sections", api.listSpaceSections)
		routes.HandleFunc("POST /sections", api.upsertSpaceSection)
		routes.HandleFunc("PUT /sections/{id}", api.upsertSpaceSection)
		routes.HandleFunc("DELETE /sections/{id}", api.deleteSpaceSection)
		routes.HandleFunc("GET /pages", api.listSpacePages)
		routes.HandleFunc("GET /pages/{id}", api.getSpacePage)
		routes.HandleFunc("POST /pages", api.upsertSpacePage)
		routes.HandleFunc("PUT /pages/{id}", api.upsertSpacePage)
		routes.HandleFunc("DELETE /pages/{id}", api.deleteSpacePage)
		routes.HandleFunc("GET /widgets", api.listWidgets)
		routes.HandleFunc("PUT /pages/{id}/blocks/{blockId}", api.upsertSpacePageBlock)
		routes.HandleFunc("DELETE /pages/{id}/blocks/{blockId}", api.deleteSpacePageBlock)
		routes.HandleFunc("POST /pages/{id}/blocks/reorder", api.reorderSpacePageBlocks)
		if !cfg.agent {
			routes.HandleFunc("GET /cards", listPrivateCards(db, vaultKey))
			routes.HandleFunc("GET /cards/{kind}/{id}", databaseVault(db, vaultKey))
			routes.HandleFunc("PUT /cards/{kind}/{id}", databaseVault(db, vaultKey))
			routes.HandleFunc("PATCH /cards/{kind}/{id}", databaseVault(db, vaultKey))
			routes.HandleFunc("DELETE /cards/{kind}/{id}", databaseVault(db, vaultKey))
			routes.HandleFunc("GET /flashcards", api.listFlashcards)
			routes.HandleFunc("GET /flashcards/study", api.studyFlashcards)
			routes.HandleFunc("GET /flashcards/activity", api.getFlashcardActivity)
			routes.HandleFunc("PUT /flashcards/activity/zone", api.setFlashcardActivityZone)
			routes.HandleFunc("POST /flashcards/import", api.importFlashcards)
			routes.HandleFunc("POST /flashcards/page", api.enableFlashcardsPage)
			routes.HandleFunc("DELETE /flashcards/{id}", api.deleteFlashcard)
			routes.HandleFunc("POST /flashcards/{id}/review", api.reviewFlashcard)
			routes.HandleFunc("POST /flashcards/reviews", api.reviewFlashcards)
			routes.HandleFunc("GET /flashcards/{id}/image", api.flashcardImage)
			registerMCPOAuth(mux, routes, api)
			routes.HandleFunc("GET /admin/allowlist", api.loginAllowlist)
			routes.HandleFunc("DELETE /admin/allowlist", api.revokeEmailAccess)
			routes.HandleFunc("GET /admin/access-requests", api.accessRequests)
			routes.HandleFunc("DELETE /admin/access-requests", api.dismissAccessRequest)
			routes.HandleFunc("GET /content-summary", api.contentSummary)
			routes.HandleFunc("POST /content/{kind}/lookup", api.lookupContent)
			routes.HandleFunc("GET /inline-sources", api.inlineSources)
			routes.HandleFunc("POST /inline-sources", api.inlineSource)
			routes.HandleFunc("GET /state", api.getState)
			routes.HandleFunc("PATCH /state", api.patchState)
			routes.HandleFunc("GET /state/{id}/history", api.history)
			routes.HandleFunc("POST /state/{id}/rollback", api.rollback)
			routes.HandleFunc("POST /agents", api.grantAgent)
			routes.HandleFunc("DELETE /agents/{id}", api.revokeAgent)
		}
		mux.Handle(cfg.prefix+"/", api.authenticate(cfg.agent, make(chan struct{}, 8), http.StripPrefix(cfg.prefix, routes)))
	}
}

func privateResponse(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

func (a *universeAPI) authenticate(agent bool, concurrent chan struct{}, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		privateResponse(w)
		if r.Method == http.MethodOptions {
			apiStatus(w, http.StatusMethodNotAllowed)
			return
		}
		origin := r.Header.Get("Origin")
		if len(r.Header.Values("Origin")) > 1 || len(r.Header.Values("Authorization")) > 1 ||
			r.Header.Get("Sec-Fetch-Site") == "cross-site" ||
			(origin != "" && (agent || origin != a.sessions.origin)) {
			apiStatus(w, http.StatusForbidden)
			return
		}
		select {
		case concurrent <- struct{}{}:
			defer func() { <-concurrent }()
		default:
			w.Header().Set("Retry-After", "1")
			apiStatus(w, http.StatusServiceUnavailable)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		r = r.WithContext(ctx)
		p := apiPrincipal{actor: "user"}
		if agent {
			if !a.agentEntryRate.allow("", 360) {
				throttled(w)
				return
			}
			token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || r.Header.Get("Cookie") != "" {
				apiStatus(w, http.StatusUnauthorized)
				return
			}
			credential, err := a.internalAgent(r, token)
			if err != nil {
				apiError(w, err)
				return
			}
			if !a.agentRate.allow(credential.ID, 60) {
				throttled(w)
				return
			}
			p.userID, p.actor, p.agent = credential.UserID, "agent:"+credential.ID, credential
			p.mcp = strings.HasPrefix(token, delegatedPrefix)
		} else {
			if !a.userRate.allow("", 600) {
				throttled(w)
				return
			}
			account, err := a.sessions.sessionAccount(r)
			if err != nil {
				apiError(w, err)
				return
			}
			if account.UserID == "" || !a.sessions.matchesSessionContext(r) {
				apiStatus(w, http.StatusUnauthorized)
				return
			}
			if r.Method != http.MethodGet && r.Method != http.MethodHead && origin == "" &&
				!strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
				apiStatus(w, http.StatusForbidden)
				return
			}
			p.userID, p.email = account.UserID, account.Email
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, apiContextKey{}, p)))
	})
}

func principal(r *http.Request) apiPrincipal {
	if value, ok := r.Context().Value(apiContextKey{}).(apiPrincipal); ok {
		return value
	}
	panic("API route called without authentication")
}

func (a *universeAPI) authorize(w http.ResponseWriter, r *http.Request, verb, kind string) bool {
	p := principal(r)
	if p.agent.ID == "" {
		return true
	}
	scope := verb + ":" + kind
	for _, allowed := range p.agent.Scopes {
		if allowed == scope {
			if verb == "read" || verb == "history" {
				if err := a.db.AuditAgent(r.Context(), p.userID, p.agent.ID, scope); err != nil {
					apiError(w, err)
					return false
				}
			}
			return true
		}
	}
	apiStatus(w, http.StatusForbidden)
	return false
}

type requestWindow struct {
	start time.Time
	count int
}

type requestLimiter struct {
	mu      sync.Mutex
	windows map[string]requestWindow
}

func (l *requestLimiter) allow(id string, limit int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.windows == nil {
		l.windows = map[string]requestWindow{}
	}
	now := time.Now()
	window := l.windows[id]
	if now.Sub(window.start) >= time.Minute {
		window = requestWindow{start: now}
	}
	if len(l.windows) >= 1024 {
		for key, old := range l.windows {
			if now.Sub(old.start) >= time.Minute {
				delete(l.windows, key)
			}
		}
		if _, exists := l.windows[id]; !exists && len(l.windows) >= 1024 {
			return false
		}
	}
	if window.count >= limit {
		return false
	}
	window.count++
	l.windows[id] = window
	return true
}

func throttled(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "60")
	apiStatus(w, http.StatusTooManyRequests)
}

func apiError(w http.ResponseWriter, err error) {
	var conflict *storage.VersionConflict
	switch {
	case errors.As(err, &conflict):
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusConflict)
		writeJSON(w, map[string]any{"error": "revision conflict", "revision": conflict.Revision})
	case errors.Is(err, storage.ErrConflict):
		apiStatus(w, http.StatusConflict)
	case errors.Is(err, storage.ErrMissing):
		apiStatus(w, http.StatusNotFound)
	case errors.Is(err, storage.ErrInvalid):
		apiStatus(w, http.StatusBadRequest)
	case errors.Is(err, storage.ErrStateLimit):
		apiStatus(w, http.StatusRequestEntityTooLarge)
	case errors.Is(err, storage.ErrRevoked):
		apiStatus(w, http.StatusUnauthorized)
	case errors.Is(err, context.DeadlineExceeded):
		apiStatus(w, http.StatusGatewayTimeout)
	default:
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			apiStatus(w, http.StatusRequestEntityTooLarge)
		} else {
			apiStatus(w, http.StatusServiceUnavailable)
		}
	}
}

func apiStatus(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	writeJSON(w, map[string]string{"error": http.StatusText(status)})
}

func decodeObject(data []byte, dest any) error {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' || !storage.ValidJSON(data) {
		return storage.ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dest); err != nil {
		return storage.ErrInvalid
	}
	return nil
}

func decodeBody(w http.ResponseWriter, r *http.Request, max int64, dest any, requireJSON bool) error {
	if requireJSON {
		media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || media != "application/json" {
			return storage.ErrInvalid
		}
	}
	data, err := io.ReadAll(limitRequestBody(w, r.Body, max))
	if err != nil {
		return err
	}
	if err := decodeObject(data, dest); err != nil {
		return err
	}
	if requireJSON {
		r.Header.Set("Universe-Request-Fingerprint", mutationFingerprint(r.Method, r.URL.EscapedPath(), data))
	}
	return nil
}

func mutationFingerprint(method, path string, data []byte) string {
	hash := sha256.Sum256(append([]byte(method+"\n"+path+"\n"), data...))
	return hex.EncodeToString(hash[:])
}

func mutationRequest(r *http.Request) (storage.Request, error) {
	p := principal(r)
	key := r.Header.Get("Idempotency-Key")
	if !validID(key) || len(key) > 128 || len(r.Header.Values("Idempotency-Key")) != 1 || r.URL.RawQuery != "" {
		return storage.Request{}, storage.ErrInvalid
	}
	return storage.Request{UserID: p.userID, Actor: p.actor, AgentID: p.agent.ID, Key: key, Fingerprint: r.Header.Get("Universe-Request-Fingerprint")}, nil
}

func validRevision(rev *int64) bool { return rev != nil && *rev >= 0 }

func writeRevision(w http.ResponseWriter, rev int64) {
	writeJSON(w, map[string]int64{"revision": rev})
}

func hexToken(value string, length int) bool {
	if len(value) != length {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}

func boundedNumber(value string, defaultValue, minValue, maxValue int64) (int64, error) {
	if value == "" {
		return defaultValue, nil
	}
	number, err := strconv.ParseInt(value, 10, 64)
	if err != nil || number < minValue || number > maxValue {
		return 0, storage.ErrInvalid
	}
	return number, nil
}
