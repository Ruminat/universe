package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"universe-api/internal/storage"
)

func TestTursoAccountRehearsal(t *testing.T) {
	if os.Getenv("UNIVERSE_TEST_TURSO_REHEARSAL") != "1" {
		t.Skip("requires two fresh rehearsal databases")
	}
	universe := openEmptyRehearsalDB(t, "UNIVERSE_REHEARSAL", "universe-rehearsal-", storage.UniverseSchema)
	ledger := openEmptyRehearsalDB(t, "UNIVERSE_MCP_REHEARSAL", "universe-mcp-rehearsal-", storage.MCPSchema)
	f := newUniverseFixture(t, storage.NewUniverse(universe), universe)
	t.Run("email_invitation", func(t *testing.T) { testInvitedEmailAccountLifecycle(t, f) })
	t.Run("mcp_accounts", func(t *testing.T) { testMCPDelegatesOnlyToTheGrantAccount(t, f, ledger) })
}

func TestTursoContentSummaryRehearsal(t *testing.T) {
	if os.Getenv("UNIVERSE_TEST_TURSO_SUMMARY_REHEARSAL") != "1" {
		t.Skip("requires a fresh Turso summary rehearsal database")
	}
	db := openEmptyRehearsalDB(t, "UNIVERSE_SUMMARY_REHEARSAL", "universe-summary-rehearsal-", storage.UniverseSchema)
	testConditionalContentSummaryIncludesTripPreviewDependencies(t, newUniverseFixture(t, storage.NewUniverse(db), db))
}

func TestTursoFullOAuthRehearsal(t *testing.T) {
	if os.Getenv("UNIVERSE_TEST_TURSO_FULL_OAUTH_REHEARSAL") != "1" {
		t.Skip("requires a fresh Turso OAuth rehearsal database")
	}
	db := openEmptyRehearsalDB(t, "UNIVERSE_FULL_OAUTH_REHEARSAL", "universe-oauth-rehearsal-", storage.UniverseSchema)
	testFullOAuthConnection(t, newUniverseFixture(t, storage.NewUniverse(db), db))
}

func openEmptyRehearsalDB(t *testing.T, environment, prefix string, schema storage.Schema) *sql.DB {
	t.Helper()
	return openRehearsalDBWith(t, environment, prefix, schema, storage.OpenTurso)
}

func openRehearsalDBWith(t *testing.T, environment, prefix string, schema storage.Schema, open func(string, string) (*sql.DB, error)) *sql.DB {
	t.Helper()
	endpoint := os.Getenv(environment + "_DATABASE_URL")
	target, err := url.Parse(endpoint)
	if err != nil || !strings.HasPrefix(target.Hostname(), prefix) || !strings.HasSuffix(target.Hostname(), ".turso.io") {
		t.Fatal("use a dedicated Turso rehearsal database")
	}
	db, err := open(endpoint, os.Getenv(environment+"_AUTH_TOKEN"))
	if err != nil {
		t.Fatal("invalid Turso rehearsal configuration")
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("close rehearsal database failed (%T)", err)
		}
	})
	var objects int
	err = db.QueryRowContext(t.Context(), `SELECT count(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'`).Scan(&objects)
	if err != nil || objects != 0 {
		t.Fatalf("rehearsal database must be empty (%T)", err)
	}
	if err := storage.Migrate(t.Context(), db, schema); err != nil {
		t.Fatalf("rehearsal migration failed (%T)", err)
	}
	return db
}

type lostCommitResponse struct {
	base  http.RoundTripper
	armed atomic.Bool
	lost  atomic.Bool
}

func (transport *lostCommitResponse) RoundTrip(request *http.Request) (*http.Response, error) {
	if !transport.armed.Load() || request.URL.Path != "/v3/cursor" || request.GetBody == nil {
		return transport.base.RoundTrip(request)
	}
	body, err := request.GetBody()
	if err != nil {
		return nil, err
	}
	var cursor struct {
		Batch struct {
			Steps []struct{ Stmt struct{ SQL string } }
		}
	}
	err = errors.Join(json.NewDecoder(body).Decode(&cursor), body.Close())
	if err != nil {
		return nil, err
	}
	response, err := transport.base.RoundTrip(request)
	if err != nil || len(cursor.Batch.Steps) == 0 || cursor.Batch.Steps[0].Stmt.SQL != "COMMIT" ||
		response.StatusCode != http.StatusOK || !transport.armed.CompareAndSwap(true, false) {
		return response, err
	}
	// Receive the actual Turso response before simulating loss on the caller's side.
	_, readErr := io.Copy(io.Discard, response.Body)
	if err := errors.Join(readErr, response.Body.Close()); err != nil {
		return nil, err
	}
	transport.lost.Store(true)
	return nil, io.ErrUnexpectedEOF
}

func TestTursoOAuthLostCommitResponse(t *testing.T) {
	if os.Getenv("UNIVERSE_TEST_TURSO_OAUTH_REHEARSAL") != "1" {
		t.Skip("requires a fresh OAuth rehearsal database")
	}
	transport := &lostCommitResponse{base: http.DefaultTransport}
	db := openRehearsalDBWith(t, "UNIVERSE_OAUTH_REHEARSAL", "universe-oauth-rehearsal-", storage.UniverseSchema,
		func(endpoint, token string) (*sql.DB, error) {
			// OpenTurso captures the RoundTripper. Limit the override to this nonparallel construction.
			http.DefaultTransport = transport
			defer func() { http.DefaultTransport = transport.base }()
			return storage.OpenTurso(endpoint, token)
		})
	f := newUniverseFixture(t, storage.NewUniverse(db), db)
	q, verifier := sortAuthRequest()
	consent := readResult[map[string]string](t, requestWithHeaders(f.mux, "POST", "/api/v1/oauth/consent?"+q.Encode(), `{"allow":true}`,
		map[string]string{
			"Cookie": sessionCookie + "=" + testAPISessionToken, "Origin": testAPIOrigin,
			"Content-Type": "application/json", sessionContextHeader: f.sessions.sessionContext(testAPISessionToken),
		}), 200)
	callback, err := url.Parse(consent["redirect"])
	if err != nil || callback.Query().Get("code") == "" {
		t.Fatal("consent did not issue a code")
	}
	form := url.Values{
		"client_id": {codexClient}, "grant_type": {"authorization_code"}, "redirect_uri": {q.Get("redirect_uri")},
		"code": {callback.Query().Get("code")}, "code_verifier": {verifier}, "resource": {q.Get("resource")},
	}
	exchange := func() *http.Response {
		return requestWithHeaders(f.mux, "POST", "/api/oauth/token", form.Encode(),
			map[string]string{"Content-Type": "application/x-www-form-urlencoded"}).Result()
	}
	transport.armed.Store(true)
	first := exchange()
	if err := first.Body.Close(); err != nil {
		t.Fatal(err)
	}
	if first.StatusCode != http.StatusServiceUnavailable || !transport.lost.Load() {
		t.Fatalf("expected a failed exchange after losing COMMIT, got HTTP %d", first.StatusCode)
	}
	var id, tokenHash string
	if err := db.QueryRowContext(t.Context(), `SELECT id, hex(token_hash) FROM api_agents WHERE audience='mcp'`).Scan(&id, &tokenHash); err != nil {
		t.Fatalf("the first exchange did not persist its grant (%T)", err)
	}
	retry := exchange()
	defer func() {
		if err := retry.Body.Close(); err != nil {
			t.Error(err)
		}
	}()
	var redeemed struct {
		Token string `json:"access_token"`
	}
	if retry.StatusCode != http.StatusOK || json.NewDecoder(retry.Body).Decode(&redeemed) != nil {
		t.Fatalf("retry did not recover the grant, got HTTP %d", retry.StatusCode)
	}
	hash := sha256.Sum256([]byte(redeemed.Token))
	if !strings.EqualFold(tokenHash, hex.EncodeToString(hash[:])) {
		t.Fatal("retry returned a different credential")
	}
	grant, err := f.universe.AuthenticateAgent(t.Context(), redeemed.Token, "mcp")
	if err != nil || grant.ID != id {
		t.Fatal("the recovered credential did not authorize the original grant")
	}
	var grants, audits int
	if err := db.QueryRowContext(t.Context(), `SELECT (SELECT count(*) FROM api_agents),
		(SELECT count(*) FROM api_agent_audit WHERE action='grant')`).Scan(&grants, &audits); err != nil || grants != 1 || audits != 1 {
		t.Fatalf("expected one grant and one audit record, got %d and %d (%T)", grants, audits, err)
	}
	replay := exchange()
	if err := replay.Body.Close(); err != nil {
		t.Fatal(err)
	}
	if replay.StatusCode != http.StatusBadRequest {
		t.Fatalf("exchanged code remained usable, got HTTP %d", replay.StatusCode)
	}
}
