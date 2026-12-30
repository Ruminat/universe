package main

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"universe-api/internal/storage"
)

func TestUniverseAPIAgentPermissionsAndOrigins(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	path := "/api/v1/state"
	cookie := sessionCookie + "=" + testAPISessionToken
	for _, row := range []struct {
		method, path, origin, authorization, fetch string
		status                                     int
	}{
		{"GET", path, "", "", "", 200},
		{"GET", path, "https://foreign.example.test", "", "", 403},
		{"GET", path, "", "", "cross-site", 403},
		{"GET", path, "", "Basic ignored", "", 401},
		{"PATCH", path, "", "", "", 403},
		{"PATCH", path, testAPIOrigin, "", "", 200},
		{"OPTIONS", path, "https://foreign.example.test", "", "", 405},
	} {
		w := requestWithHeaders(f.mux, row.method, row.path, `{"revision":0,"values":{}}`, map[string]string{
			"Cookie": cookie, "Origin": row.origin, "Authorization": row.authorization,
			sessionContextHeader: f.sessions.sessionContext(testAPISessionToken),
			"Sec-Fetch-Site":     row.fetch, "Content-Type": "application/json", "Idempotency-Key": "cookie-write",
		})
		expectStatus(t, w, row.status)
		if w.Header().Get("Cache-Control") != "private, no-store" || w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("incorrect private response headers")
		}
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "grant-example", `{"scopes":["read:vault"],"lifetimeSeconds":600}`), 400)
	agent := readResult[struct {
		storage.Agent
		Token string
	}](t,
		requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "grant-example", `{"scopes":["read:trip"],"lifetimeSeconds":600}`), 201)
	if agent.ID == "" || !strings.HasPrefix(agent.Token, agentPrefix) {
		t.Fatal("server did not issue scoped credential")
	}
	replay := readResult[struct {
		storage.Agent
		Token string
	}](t,
		requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "grant-example", `{"scopes":["read:trip"],"lifetimeSeconds":600}`), 201)
	if replay.ID != agent.ID || replay.Token != agent.Token || replay.ExpiresAt != agent.ExpiresAt {
		t.Fatal("retry minted a different credential")
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "grant-example", `{"scopes":["read:event"],"lifetimeSeconds":600}`), 409)

	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/trip", agent.Token, "", ""), 200)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/event", agent.Token, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/auth", agent.Token, "", ""), 400)
	expectStatus(t, requestAPI(f.mux, "PATCH", "/internal/v1/content/trip/synthetic", agent.Token, "key", `{}`), 403)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/trip", testAPISessionToken, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "POST", "/internal/v1/search", agent.Token, "", `{"q":"synthetic"}`), 403)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/state", agent.Token, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "GET", testPinCardPath, agent.Token, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", agent.Token, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "POST", "/internal/v1/agents", agent.Token, "", `{}`), 404)
	expectStatus(t, requestWithHeaders(f.mux, "GET", "/internal/v1/content/trip", "", map[string]string{
		"Authorization": "Bearer " + agent.Token, "Origin": testAPIOrigin,
	}), 403)
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+agent.ID, testAPISessionToken, "", ""), 204)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/trip", agent.Token, "", ""), 401)
	var rows int
	if err := f.db.QueryRow("SELECT count(*) FROM api_agent_audit WHERE agent_id = ?", agent.ID).Scan(&rows); err != nil || rows != 3 {
		t.Fatalf("missing grant, read or revoke audit: %d (%T)", rows, err)
	}
}

func TestDatabaseEmailLoginAndRevocation(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	sent := make(chan string, 1)
	a.send = func(_ context.Context, _, value string) error { sent <- value; return nil }
	started := loginRequest(a, "request", `{"email":"person@example.test"}`, "", testAPIOrigin)
	challenge := field(t, started, "challenge")
	code := receiveEmailCode(t, sent)

	other, err := newSessionAuth("", a.email, a.origin, a.key, "unused", "unused")
	if err != nil {
		t.Fatal(err)
	}
	if err := other.useDatabase(t.Context(), f.universe); err != nil {
		t.Fatal(err)
	}
	verification := jsonBody(t, map[string]string{"challenge": challenge, "code": code})
	verified := loginRequest(other, "verify", verification, "", testAPIOrigin)
	token := readResult[map[string]string](t, verified, 200)["token"]
	cookies := verified.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatal("database login changed session cookie security")
	}
	expectStatus(t, loginRequest(a, "verify", verification, "", testAPIOrigin), 401)
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", token, "", ""), 200)
	expectStatus(t, loginRequest(other, "logout-all", `{}`, token, ""), 200)
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", token, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", testAPISessionToken, "", ""), 401)
}

func TestStaleBrowserContextCannotUseReplacementCookie(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-browser-replacement"
	testAccount(t, f, otherToken)
	checkStatus := func(token string) sessionStatus {
		t.Helper()
		return readResult[sessionStatus](t, requestWithHeaders(f.mux, "GET", "/api/login/session", "", map[string]string{
			"Cookie": sessionCookie + "=" + token,
		}), 200)
	}
	owner, other := checkStatus(testAPISessionToken), checkStatus(otherToken)
	if owner.Context == "" || other.Context == "" || owner.Context == other.Context || !owner.LegacyOwner || other.LegacyOwner {
		t.Fatal("endpoint did not pin an authenticated session or distinguish the legacy owner")
	}
	request := func(method, path, context, body string) *httptest.ResponseRecorder {
		return requestWithHeaders(f.mux, method, path, body, map[string]string{
			"Cookie": sessionCookie + "=" + otherToken, "Origin": testAPIOrigin,
			sessionContextHeader: context, "Content-Type": "application/json",
		})
	}
	expectStatus(t, request("GET", "/api/v1/content/document", owner.Context, ""), 401)
	expectStatus(t, request("PATCH", "/api/state", owner.Context, `{"fold.stale":true}`), 401)
	expectStatus(t, request("PUT", testPinCardPath, owner.Context, jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"synthetic-stale"}`})), 401)
	expectStatus(t, request("PATCH", "/api/state", "", `{"fold.unbound":true}`), 401)
	state := readResult[map[string]bool](t, request("GET", "/api/state", other.Context, ""), 200)
	if len(state) != 0 {
		t.Fatal("stale request changed state")
	}
	vault := readResult[vaultDoc](t, request("GET", testPinCardPath, other.Context, ""), 200)
	if vault.Rev != 0 || vault.Blob != "" {
		t.Fatal("stale request changed Vault")
	}
}

func TestUniverseAPIAgentRateLimit(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	grant := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "rate-agent",
		`{"scopes":["read:trip"],"lifetimeSeconds":600}`), 201)
	for range 60 {
		expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/trip", grant.Token, "", ""), 200)
	}
	w := requestAPI(f.mux, "GET", "/internal/v1/content/trip", grant.Token, "", "")
	expectStatus(t, w, 429)
	if w.Header().Get("Retry-After") == "" {
		t.Fatal("rate limit is missing Retry-After")
	}
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/content/trip", testAPISessionToken, "", ""), 200)
}

func TestUniverseAPIBusyAllowsShortRetry(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	api := &universeAPI{db: storage.NewUniverse(f.db), sessions: f.sessions}
	slots := make(chan struct{}, 8)
	for range cap(slots) {
		slots <- struct{}{}
	}
	handler := api.authenticate(false, slots, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	busy := requestAPI(handler, "GET", "/api/v1/content-summary", testAPISessionToken, "", "")
	expectStatus(t, busy, http.StatusServiceUnavailable)
	if busy.Header().Get("Retry-After") != "1" {
		t.Fatal("temporary saturation did not offer a short retry")
	}
	<-slots
	expectStatus(t, requestAPI(handler, "GET", "/api/v1/content-summary", testAPISessionToken, "", ""), http.StatusNoContent)
}

func TestUniverseAPIUnavailableAuthDoesNotClearSession(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	if err := f.db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/auth", "/api/login/session", "/api/v1/state", testPinCardPath} {
		w := requestAPI(f.mux, "GET", path, testAPISessionToken, "", "")
		expectStatus(t, w, 503)
		if strings.Contains(w.Body.String(), "database is closed") || w.Header().Get("Set-Cookie") != "" {
			t.Fatal("auth outage leaked details or removed a session")
		}
	}
}

func TestRequestObservationOmitsPrivateRequestData(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	handler := observeRequests(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusGatewayTimeout)
	}), f.db, logger)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/content/document/synthetic-id?q=synthetic-query", nil)
	request.Header.Set("Cookie", "test=synthetic-cookie")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusGatewayTimeout)
	for _, secret := range []string{"synthetic-id", "synthetic-query", "synthetic-cookie"} {
		if strings.Contains(logs.String(), secret) {
			t.Fatal("request data appeared in observability log")
		}
	}
	var entry struct {
		Operation string `json:"operation"`
		Status    int    `json:"status"`
	}
	if err := json.Unmarshal(logs.Bytes(), &entry); err != nil || entry.Operation != "content" || entry.Status != http.StatusGatewayTimeout {
		t.Fatalf("unexpected observability entry: %+v (%v)", entry, err)
	}
}
