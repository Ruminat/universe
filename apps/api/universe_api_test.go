package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"
)

const (
	testAPIOrigin       = "https://universe.example.test"
	testAPISessionToken = "synthetic-user-session"
	testPinCardPath     = "/api/v1/cards/pin/12345678901234567890123456789012"
)

type universeFixture struct {
	mux      *http.ServeMux
	db       *sql.DB
	universe *storage.Universe
	sessions *sessionAuth
}

func testUniverse(t *testing.T) universeFixture {
	t.Helper()
	path := filepath.Join(t.TempDir(), "universe.sqlite")
	seedSQLiteTemplate(t, path, storage.UniverseSchema)
	universe, db, err := openUniverse(path, false, &storage.TursoDrain{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return newUniverseFixture(t, universe, db)
}

func newUniverseFixture(t *testing.T, universe *storage.Universe, db *sql.DB) universeFixture {
	t.Helper()
	sessions, err := newSessionAuth("", "person@example.test", testAPIOrigin, strings.Repeat("synthetic-key", 4), "unused", "unused")
	if err != nil {
		t.Fatal(err)
	}
	if err := sessions.useDatabase(t.Context(), universe); err != nil {
		t.Fatal(err)
	}
	if err := sessions.configureAdmins(sessions.email); err != nil {
		t.Fatal(err)
	}
	sessions.send = func(context.Context, string, string) error { return nil }
	_, authRevision, err := universe.ReadAuth(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if err := universe.SaveAuth(t.Context(), storage.AuthState{Sessions: map[string]time.Time{
		sessions.hash(testAPISessionToken): time.Now().Add(time.Hour),
	}}, authRevision); err != nil {
		t.Fatal(err)
	}
	block, err := aes.NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	key, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	registerUniverseAPI(mux, universe, sessions, key)
	mux.HandleFunc("/api/login/", sessions.handle)
	mux.HandleFunc("/api/auth", sessions.guard(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	return universeFixture{mux, db, universe, sessions}
}

func testAccount(t *testing.T, f universeFixture, token string) string {
	t.Helper()
	id := randomToken()[:32]
	if _, err := f.db.ExecContext(t.Context(), "INSERT INTO users(id, email) VALUES (?, ?)", id, id+"@example.test"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.ExecContext(t.Context(), `INSERT INTO auth_sessions(token_hash, user_id, expires_at)
		VALUES (unhex(?), ?, ?)`, f.sessions.hash(token), id, time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	return id
}

func requestAPI(handler http.Handler, method, path, token, key, body string) *httptest.ResponseRecorder {
	return requestWithHeaders(handler, method, path, body, map[string]string{
		"Authorization": "Bearer " + token, "Idempotency-Key": key, "Content-Type": "application/json",
	})
}

func requestWithHeaders(handler http.Handler, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range headers {
		if v != "" {
			r.Header.Set(k, v)
		}
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func expectStatus(t *testing.T, w *httptest.ResponseRecorder, status int) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("HTTP status %d, expected %d", w.Code, status)
	}
}

func readResult[T any](t *testing.T, w *httptest.ResponseRecorder, status int) T {
	t.Helper()
	expectStatus(t, w, status)
	var result T
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatalf("unexpected response type (%T)", err)
	}
	return result
}

func jsonBody(t *testing.T, body any) string {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
