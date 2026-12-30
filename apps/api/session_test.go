package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func testSession(t *testing.T) (*sessionAuth, *string) {
	t.Helper()
	a, err := newSessionAuth(filepath.Join(t.TempDir(), "auth.json"), "owner@example.com", "https://universe.example", strings.Repeat("k", 32), "fake-key", "Universe <auth@example.com>")
	if err != nil {
		t.Fatal(err)
	}
	code := ""
	a.send = func(_ context.Context, _, c string) error { code = c; return nil }
	return a, &code
}

func loginRequest(a *sessionAuth, path, body, token, origin string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "/api/login/"+path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	w := httptest.NewRecorder()
	a.handle(w, r)
	return w
}

func field(t *testing.T, w *httptest.ResponseRecorder, key string) string {
	t.Helper()
	if w.Code != 200 {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var v map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	s, ok := v[key].(string)
	if !ok {
		t.Fatalf("missing %s", key)
	}
	return s
}

func issueSession(t *testing.T, a *sessionAuth, code *string) string {
	t.Helper()
	id := field(t, loginRequest(a, "request", `{"email":"owner@example.com"}`, "", ""), "challenge")
	return field(t, loginRequest(a, "verify", `{"challenge":"`+id+`","code":"`+*code+`"}`, "", ""), "token")
}

func sessionIsValid(t *testing.T, a *sessionAuth, r *http.Request) bool {
	t.Helper()
	authenticated, err := a.valid(r)
	if err != nil {
		t.Fatal(err)
	}
	return authenticated
}

func TestEmailSessionLifecycle(t *testing.T) {
	t.Parallel()
	a, code := testSession(t)
	id := field(t, loginRequest(a, "request", `{"email":"owner@example.com"}`, "", ""), "challenge")
	body := `{"challenge":"` + id + `","code":"` + *code + `"}`
	w := loginRequest(a, "verify", body, "", a.origin)
	token := field(t, w, "token")
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatal("unsafe cookie")
	}
	if loginRequest(a, "verify", body, "", "").Code != 401 {
		t.Fatal("code reused")
	}
	raw, err := os.ReadFile(a.path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), token) || strings.Contains(string(raw), `"`+*code+`"`) {
		t.Fatal("credentials persisted in plaintext")
	}
	b, err := newSessionAuth(a.path, a.email, a.origin, a.key, "fake", "fake")
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/api/state", nil)
	r.AddCookie(cookies[0])
	if !sessionIsValid(t, b, r) {
		t.Fatal("session lost on restart")
	}
	a.now = func() time.Time { return time.Now().Add(sessionLifetime + time.Minute) }
	if sessionIsValid(t, a, r) {
		t.Fatal("expired session accepted")
	}
	if loginRequest(b, "logout", `{}`, token, "").Code != 200 || sessionIsValid(t, b, r) {
		t.Fatal("logout failed")
	}
}

func TestEmailLoginLimits(t *testing.T) {
	t.Parallel()
	a, code := testSession(t)
	if loginRequest(a, "request", `{"email":"other@example.com"}`, "", "").Code != 403 || *code != "" {
		t.Fatal("allowlist bypass")
	}
	id := field(t, loginRequest(a, "request", `{"email":"owner@example.com"}`, "", ""), "challenge")
	if loginRequest(a, "request", `{"email":"owner@example.com"}`, "", "").Code != 429 {
		t.Fatal("no cooldown")
	}
	for range 5 {
		if loginRequest(a, "verify", `{"challenge":"`+id+`","code":"wrong"}`, "", "").Code != 401 {
			t.Fatal("wrong code accepted")
		}
	}
	if loginRequest(a, "verify", `{"challenge":"`+id+`","code":"`+*code+`"}`, "", "").Code != 401 {
		t.Fatal("attempt limit bypass")
	}
	a.now = func() time.Time { return time.Now().Add(2 * time.Minute) }
	id = field(t, loginRequest(a, "request", `{"email":"owner@example.com"}`, "", ""), "challenge")
	a.now = func() time.Time { return time.Now().Add(13 * time.Minute) }
	if loginRequest(a, "verify", `{"challenge":"`+id+`","code":"`+*code+`"}`, "", "").Code != 401 {
		t.Fatal("expired code accepted")
	}
}

func TestSessionCSRFAndRevocation(t *testing.T) {
	t.Parallel()
	a, code := testSession(t)
	token := issueSession(t, a, code)
	guard := a.guard(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	for _, test := range []struct {
		origin string
		bearer bool
		want   int
	}{{"", false, 403}, {"https://evil.example", false, 403}, {a.origin, false, 204}, {"", true, 204}, {"https://evil.example", true, 403}} {
		r := httptest.NewRequest("PATCH", "/api/state", nil)
		r.Header.Set("Origin", test.origin)
		if test.bearer {
			r.Header.Set("Authorization", "Bearer "+token)
		} else {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		}
		w := httptest.NewRecorder()
		guard(w, r)
		if w.Code != test.want {
			t.Fatalf("csrf: got %d want %d", w.Code, test.want)
		}
	}
	if loginRequest(a, "logout-all", `{}`, token, "https://evil.example").Code != 403 {
		t.Fatal("cross-site logout")
	}
	a.now = func() time.Time { return time.Now().Add(2 * time.Minute) }
	second := issueSession(t, a, code)
	if loginRequest(a, "logout-all", `{}`, token, "").Code != 200 {
		t.Fatal("logout all")
	}
	r := httptest.NewRequest("GET", "/api/state", nil)
	r.Header.Set("Authorization", "Bearer "+second)
	if sessionIsValid(t, a, r) {
		t.Fatal("second session not revoked")
	}
}

func TestConcurrentCodeUse(t *testing.T) {
	t.Parallel()
	a, code := testSession(t)
	id := field(t, loginRequest(a, "request", `{"email":"owner@example.com"}`, "", ""), "challenge")
	body := `{"challenge":"` + id + `","code":"` + *code + `"}`
	results := make(chan int, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() { defer wg.Done(); results <- loginRequest(a, "verify", body, "", "").Code }()
	}
	wg.Wait()
	close(results)
	success := 0
	for result := range results {
		if result == 200 {
			success++
		}
	}
	if success != 1 {
		t.Fatal("code used more than once")
	}
}
