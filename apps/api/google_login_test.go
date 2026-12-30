package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func setupGoogleTestProvider(t *testing.T, info *googleUserInfo, wantCode string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			if err := r.ParseForm(); err != nil {
				http.Error(w, "bad form", http.StatusBadRequest)
				return
			}
			if r.FormValue("code") != wantCode || r.FormValue("code_verifier") == "" {
				http.Error(w, "invalid code or verifier", http.StatusBadRequest)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			if err := json.NewEncoder(w).Encode(map[string]any{
				"access_token": "google-access-token",
				"token_type":   "Bearer",
				"expires_in":   3600,
			}); err != nil {
				t.Errorf("encode token response: %v", err)
			}
		case "/userinfo":
			if r.Header.Get("Authorization") != "Bearer google-access-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			if err := json.NewEncoder(w).Encode(info); err != nil {
				t.Errorf("encode userinfo response: %v", err)
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func newTestDatabaseAuthWithGoogle(t *testing.T, provider *httptest.Server) (*sessionAuth, *storage.Universe) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "universe.db")
	db := openTemplateSQLite(t, dbPath, storage.UniverseSchema)
	u := storage.NewUniverse(db)
	auth, err := newSessionAuth("", "owner@example.com", "https://universe.shrek-labs.dev", strings.Repeat("k", 32), "re_test", "Universe <login@example.com>")
	if err != nil {
		t.Fatalf("newSessionAuth: %v", err)
	}
	auth.invites = true
	if err := auth.configureAdmins("admin@example.com"); err != nil {
		t.Fatalf("configureAdmins: %v", err)
	}
	if err := auth.useDatabase(context.Background(), u); err != nil {
		t.Fatalf("useDatabase: %v", err)
	}
	if provider != nil {
		if err := auth.configureGoogle("client-id", "client-secret"); err != nil {
			t.Fatalf("configureGoogle: %v", err)
		}
		auth.google.oauth.Endpoint.AuthURL = provider.URL + "/auth"
		auth.google.oauth.Endpoint.TokenURL = provider.URL + "/token"
		auth.google.userInfoURL = provider.URL + "/userinfo"
		auth.google.httpClient = provider.Client()
	}
	return auth, u
}

func startGoogleFlow(t *testing.T, auth *sessionAuth, next string) (*http.Cookie, string) {
	t.Helper()
	target := "/api/login/google/start"
	if next != "" {
		target += "?next=" + url.QueryEscape(next)
	}
	req := httptest.NewRequest(http.MethodGet, target, nil)
	rec := httptest.NewRecorder()
	auth.handle(rec, req)
	if rec.Code != http.StatusFound {
		t.Fatalf("start status = %d, want 302", rec.Code)
	}
	loc, err := url.Parse(rec.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse location: %v", err)
	}
	state := loc.Query().Get("state")
	if state == "" || loc.Query().Get("code_challenge") == "" || loc.Query().Get("code_challenge_method") != "S256" {
		t.Fatalf("missing oauth pkce/state params in %q", loc.String())
	}
	var stateCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == googleOAuthCookie {
			stateCookie = c
		}
	}
	if stateCookie == nil || !stateCookie.HttpOnly || !stateCookie.Secure || stateCookie.SameSite != http.SameSiteLaxMode || stateCookie.Path != "/" {
		t.Fatalf("unexpected oauth state cookie: %+v", stateCookie)
	}
	return stateCookie, state
}

func TestGoogleLoginDisabled(t *testing.T) {
	t.Parallel()
	auth, _ := newTestDatabaseAuthWithGoogle(t, nil)

	rec := httptest.NewRecorder()
	auth.handle(rec, httptest.NewRequest(http.MethodGet, "/api/login/session", nil))
	var status sessionStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	if status.GoogleEnabled {
		t.Fatalf("expected googleEnabled=false when not configured")
	}

	for _, path := range []string{"/api/login/google/start", "/api/login/google/callback"} {
		rec = httptest.NewRecorder()
		auth.handle(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", path, rec.Code)
		}
	}
}

func TestGoogleLoginDatabaseFlow(t *testing.T) {
	t.Parallel()
	userInfo := &googleUserInfo{Email: "owner@example.com", EmailVerified: true}
	provider := setupGoogleTestProvider(t, userInfo, "valid-code")
	auth, u := newTestDatabaseAuthWithGoogle(t, provider)

	// Session reports googleEnabled=true.
	rec := httptest.NewRecorder()
	auth.handle(rec, httptest.NewRequest(http.MethodGet, "/api/login/session", nil))
	var status sessionStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	if !status.GoogleEnabled {
		t.Fatalf("expected googleEnabled=true")
	}

	// 1. Owner login succeeds and redirects to /travel/.
	stateCookie, state := startGoogleFlow(t, auth, "/travel/")
	cbReq := httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec := httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/travel/" {
		t.Fatalf("owner callback = %d %q, want 302 /travel/", cbRec.Code, cbRec.Header().Get("Location"))
	}
	var sessionC *http.Cookie
	for _, c := range cbRec.Result().Cookies() {
		if c.Name == sessionCookie {
			sessionC = c
		}
	}
	if sessionC == nil || sessionC.Value == "" {
		t.Fatalf("expected session cookie after owner login")
	}
	sessReq := httptest.NewRequest(http.MethodGet, "/api/login/session", nil)
	sessReq.AddCookie(sessionC)
	sessRec := httptest.NewRecorder()
	auth.handle(sessRec, sessReq)
	if err := json.Unmarshal(sessRec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	if !status.Authenticated || status.Email != "owner@example.com" || !status.LegacyOwner {
		t.Fatalf("unexpected owner session status: %+v", status)
	}

	// 2. Stranger without invite gets invite-required redirect and records an access request when invites are enabled.
	userInfo.Email = "stranger@example.com"
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/login#invite-required=1&email=stranger%40example.com" {
		t.Fatalf("stranger callback = %d %q, want invite-required", cbRec.Code, cbRec.Header().Get("Location"))
	}
	reqPage, err := u.ListAccessRequests(context.Background(), "stranger@example.com", 10, 0, nil)
	if err != nil || reqPage.Total != 1 || reqPage.Items[0].Provider != "google" {
		t.Fatalf("expected recorded google access request, got %+v (%v)", reqPage, err)
	}

	// 2b. When invites are disabled, stranger gets legacy no_access redirect.
	auth.invites = false
	userInfo.Email = "stranger2@example.com"
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/login#google-error=no_access" {
		t.Fatalf("stranger without invites callback = %d %q, want no_access", cbRec.Code, cbRec.Header().Get("Location"))
	}
	auth.invites = true

	// 3. Invited user succeeds and consumes invite.
	if _, err := u.InviteEmail(context.Background(), "invited@example.com", time.Now(), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("invite: %v", err)
	}
	userInfo.Email = "invited@example.com"
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/" {
		t.Fatalf("invited callback = %d %q, want 302 /", cbRec.Code, cbRec.Header().Get("Location"))
	}

	// 4. Unverified Google email is rejected.
	userInfo.Email = "admin@example.com"
	userInfo.EmailVerified = false
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/login#google-error=unverified_email" {
		t.Fatalf("unverified callback = %d %q, want unverified_email", cbRec.Code, cbRec.Header().Get("Location"))
	}

	// 5. Verified admin email succeeds.
	userInfo.EmailVerified = true
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/" {
		t.Fatalf("admin callback = %d %q, want 302 /", cbRec.Code, cbRec.Header().Get("Location"))
	}
}

func TestGoogleLoginSecurityEdgeCases(t *testing.T) {
	t.Parallel()
	userInfo := &googleUserInfo{Email: "owner@example.com", EmailVerified: true}
	provider := setupGoogleTestProvider(t, userInfo, "valid-code")
	auth, _ := newTestDatabaseAuthWithGoogle(t, provider)

	// Bad state.
	stateCookie, _ := startGoogleFlow(t, auth, "/")
	cbReq := httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state=wrong", nil)
	cbReq.AddCookie(stateCookie)
	cbRec := httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Header().Get("Location") != "/login#google-error=state" {
		t.Fatalf("bad state redirect = %q", cbRec.Header().Get("Location"))
	}

	// Cancelled by user.
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?error=access_denied", nil)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Header().Get("Location") != "/login#google-error=cancelled" {
		t.Fatalf("cancelled redirect = %q", cbRec.Header().Get("Location"))
	}

	// Expired state cookie.
	now := time.Now()
	auth.now = func() time.Time { return now }
	stateCookie, state := startGoogleFlow(t, auth, "/")
	auth.now = func() time.Time { return now.Add(googleOAuthLifetime + time.Minute) }
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Header().Get("Location") != "/login#google-error=state" {
		t.Fatalf("expired state redirect = %q", cbRec.Header().Get("Location"))
	}

	// Sanitize next redirects.
	cases := map[string]string{
		"":                                     "/",
		"https://evil.example/":                "/",
		"//evil.example/travel/":               "/",
		"/unknown/":                            "/",
		"/medicine/":                           "/medicine/",
		"/p/my-page_1/":                        "/p/my-page_1/",
		"/api/oauth/authorize?client_id=codex": "/api/oauth/authorize?client_id=codex",
		"/api/oauth/authorize":                 "/",
	}
	for input, want := range cases {
		if got := sanitizeGoogleNext(input); got != want {
			t.Errorf("sanitizeGoogleNext(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestGoogleLoginFileMode(t *testing.T) {
	t.Parallel()
	userInfo := &googleUserInfo{Email: "owner@example.com", EmailVerified: true}
	provider := setupGoogleTestProvider(t, userInfo, "valid-code")
	authPath := filepath.Join(t.TempDir(), "auth.json")
	auth, err := newSessionAuth(authPath, "owner@example.com", "https://universe.shrek-labs.dev", strings.Repeat("k", 32), "re_test", "Universe <login@example.com>")
	if err != nil {
		t.Fatalf("newSessionAuth: %v", err)
	}
	if err := auth.configureGoogle("client-id", "client-secret"); err != nil {
		t.Fatalf("configureGoogle: %v", err)
	}
	auth.google.oauth.Endpoint.AuthURL = provider.URL + "/auth"
	auth.google.oauth.Endpoint.TokenURL = provider.URL + "/token"
	auth.google.userInfoURL = provider.URL + "/userinfo"
	auth.google.httpClient = provider.Client()

	stateCookie, state := startGoogleFlow(t, auth, "/random/")
	cbReq := httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec := httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Code != http.StatusFound || cbRec.Header().Get("Location") != "/random/" {
		t.Fatalf("file mode owner callback = %d %q", cbRec.Code, cbRec.Header().Get("Location"))
	}

	userInfo.Email = "other@example.com"
	stateCookie, state = startGoogleFlow(t, auth, "/")
	cbReq = httptest.NewRequest(http.MethodGet, "/api/login/google/callback?code=valid-code&state="+state, nil)
	cbReq.AddCookie(stateCookie)
	cbRec = httptest.NewRecorder()
	auth.handle(cbRec, cbReq)
	if cbRec.Header().Get("Location") != "/login#google-error=no_access" {
		t.Fatalf("file mode stranger callback = %q", cbRec.Header().Get("Location"))
	}
}

func TestLoadGoogleCredentials(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "google.json")
	if err := os.WriteFile(path, []byte(`{"web":{"client_id":"cid","client_secret":"csec"}}`), 0o600); err != nil {
		t.Fatalf("write creds: %v", err)
	}
	id, secret, err := loadGoogleCredentials("", "", path)
	if err != nil || id != "cid" || secret != "csec" {
		t.Fatalf("loadGoogleCredentials(file) = (%q, %q, %v)", id, secret, err)
	}
	if _, _, err := loadGoogleCredentials("only-id", "", ""); err == nil {
		t.Fatalf("expected error for partial google config")
	}
}
