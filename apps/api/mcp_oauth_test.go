package main

import (
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func sortAuthRequest() (url.Values, string) {
	verifier := randomToken()
	digest := sha256.Sum256([]byte(verifier))
	return url.Values{
		"response_type": {"code"}, "client_id": {"codex"}, "scope": {"sort:documents"}, "resource": {testAPIOrigin + "/mcp"},
		"redirect_uri": {"http://127.0.0.1:65530/callback"}, "state": {randomToken()},
		"code_challenge_method": {"S256"}, "code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])},
	}, verifier
}

func TestSortOAuthRequestValidation(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	q, _ := sortAuthRequest()
	expectStatus(t, requestWithHeaders(f.mux, "GET", "/api/oauth/authorize?"+q.Encode(), "", nil), 200)
	for _, tc := range []struct{ field, value string }{
		{"scope", "write:billing"},
		{"client_id", "another"},
		{"resource", "https://another.example/mcp"},
		{"code_challenge_method", "plain"},
		{"code_challenge", "invalid"},
		{"state", ""},
		{"redirect_uri", "https://example.test/callback"},
		{"redirect_uri", "http://127.0.0.1:1234/callback#"},
		{"redirect_uri", "http://127.0.0.1:1234@external.example/callback"},
		{"redirect_uri", "http://localhost:1234/callback?next=elsewhere"},
		{"redirect_uri", "http://127.0.0.1:65536/callback"},
		{"redirect_uri", "http://127.0.0.1:1234/other"},
		{"redirect_uri", "http://127.0.0.1:1234/callback/wrong-server"},
	} {
		p, _ := sortAuthRequest()
		p.Set(tc.field, tc.value)
		expectStatus(t, requestWithHeaders(f.mux, "GET", "/api/oauth/authorize?"+p.Encode(), "", nil), 400)
	}
	q.Add("state", "again")
	expectStatus(t, requestWithHeaders(f.mux, "GET", "/api/oauth/authorize?"+q.Encode(), "", nil), 400)
}

func TestSortOAuthConsentExchangeAndRevocation(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	otherToken := randomToken()
	otherID := testAccount(t, f, otherToken)
	q, verifier := sortAuthRequest()
	path := "/api/v1/oauth/consent?" + q.Encode()
	headers := map[string]string{"Cookie": sessionCookie + "=" + otherToken, "Origin": testAPIOrigin, sessionContextHeader: f.sessions.sessionContext(otherToken), "Content-Type": "application/json"}
	approve := `{"allow":true}`
	expectStatus(t, requestWithHeaders(f.mux, "POST", path, approve, nil), 401)
	headers["Origin"] = "https://other.example"
	expectStatus(t, requestWithHeaders(f.mux, "POST", path, approve, headers), 403)
	headers["Origin"] = testAPIOrigin
	headers[sessionContextHeader] = f.sessions.sessionContext(testAPISessionToken)
	expectStatus(t, requestWithHeaders(f.mux, "POST", path, approve, headers), 401)
	headers[sessionContextHeader] = f.sessions.sessionContext(otherToken)
	preview := readResult[map[string]string](t, requestWithHeaders(f.mux, "GET", path, "", headers), 200)
	if preview["email"] != otherID+"@example.test" {
		t.Fatal("incorrect consent account")
	}
	decide := func(body string) url.Values {
		resp := readResult[map[string]string](t, requestWithHeaders(f.mux, "POST", path, body, headers), 200)
		callback, err := url.Parse(resp["redirect"])
		if err != nil || callback.Scheme+"://"+callback.Host+callback.Path != q.Get("redirect_uri") {
			t.Fatal("invalid callback")
		}
		result := callback.Query()
		if result.Get("state") != q.Get("state") || result.Get("iss") != testAPIOrigin {
			t.Fatal("unbound callback")
		}
		return result
	}
	denied := decide(`{"allow":false}`)
	if denied.Get("error") != "access_denied" || denied.Has("code") {
		t.Fatal("cancellation issued a code")
	}
	form := url.Values{"client_id": {"codex"}, "grant_type": {"authorization_code"}, "redirect_uri": {q.Get("redirect_uri")}, "code": {decide(approve).Get("code")}, "code_verifier": {verifier}, "resource": {testAPIOrigin + "/mcp"}}
	exchange := func(p url.Values) *httptest.ResponseRecorder {
		return requestWithHeaders(f.mux, "POST", "/api/oauth/token", p.Encode(), map[string]string{"Content-Type": "application/x-www-form-urlencoded"})
	}
	for _, tc := range []struct{ key, value string }{{"resource", testAPIOrigin + "/other"}, {"code_verifier", randomToken()}, {"redirect_uri", "http://localhost:4000/callback"}, {"client_id", "other"}} {
		bad, err := url.ParseQuery(form.Encode())
		if err != nil {
			t.Fatal(err)
		}
		bad.Set(tc.key, tc.value)
		expectStatus(t, exchange(bad), 400)
	}
	if _, err := f.db.ExecContext(t.Context(), `CREATE TRIGGER reject_test_grant BEFORE INSERT ON api_agent_audit
		BEGIN SELECT RAISE(ABORT, 'synthetic storage outage'); END`); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, exchange(form), 503)
	if _, err := f.db.ExecContext(t.Context(), "DROP TRIGGER reject_test_grant"); err != nil {
		t.Fatal(err)
	}
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- exchange(form) }()
	}
	var token string
	for range 2 {
		resp := <-results
		if resp.Code == http.StatusOK && token == "" {
			value := readResult[struct {
				Token string `json:"access_token"`
				Scope string `json:"scope"`
			}](t, resp, 200)
			if !strings.HasPrefix(value.Token, mcpAgentPrefix) || value.Scope != sortScope {
				t.Fatal("invalid grant")
			}
			token = value.Token
		} else if resp.Code == http.StatusServiceUnavailable {
			if resp.Header().Get("Retry-After") != "1" {
				t.Fatal("a concurrent exchange must be retryable")
			}
		} else {
			expectStatus(t, resp, 400)
		}
	}
	if token == "" {
		t.Fatal("missing grant")
	}
	expectStatus(t, exchange(form), 400)
	grant, err := f.universe.AuthenticateAgent(t.Context(), token, "mcp")
	if err != nil || grant.UserID != otherID || !slices.Equal(grant.Scopes, sortPermissions) {
		t.Fatal("wrong owner or permissions")
	}
	if _, err := f.universe.AuthenticateAgent(t.Context(), token, "api"); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("wrong audience accepted")
	}
	for _, tc := range []struct {
		token string
		count int
	}{{testAPISessionToken, 0}, {otherToken, 1}} {
		grants := readResult[[]storage.Agent](t, requestAPI(f.mux, "GET", "/api/v1/oauth/connections", tc.token, "", ""), 200)
		if len(grants) != tc.count || (tc.count == 1 && grants[0].ID != grant.ID) {
			t.Fatal("incorrect connections")
		}
	}
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+grant.ID, otherToken, "", ""), 204)
	if _, err := f.universe.AuthenticateAgent(t.Context(), token, "mcp"); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("revoked grant was usable")
	}
	form.Set("code", decide(approve).Get("code"))
	now := time.Now()
	f.sessions.now = func() time.Time { return now.Add(oauthCodeLifetime + time.Second) }
	expectStatus(t, exchange(form), 400)
	form.Set("code", decide(approve).Get("code"))
	expectStatus(t, requestWithHeaders(f.mux, "POST", "/api/login/logout", "{}", headers), 200)
	expectStatus(t, exchange(form), 400)
}

func TestFullOAuthConnection(t *testing.T) {
	t.Parallel()
	testFullOAuthConnection(t, testUniverse(t))
}

func testFullOAuthConnection(t *testing.T, f universeFixture) {
	t.Helper()
	const otherSession = "synthetic-full-oauth-session"
	owner := testAccount(t, f, otherSession)
	type credentials struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Scope   string `json:"scope"`
		Expiry  int64  `json:"expires_in"`
	}
	exchange := func(handler http.Handler, form url.Values) *httptest.ResponseRecorder {
		return requestWithHeaders(handler, "POST", "/api/oauth/token", form.Encode(),
			map[string]string{"Content-Type": "application/x-www-form-urlencoded"})
	}
	connect := func() credentials {
		t.Helper()
		q, verifier := sortAuthRequest()
		q.Del("scope") // The default grants full access after explicit approval.
		path := "/api/v1/oauth/consent?" + q.Encode()
		if got := field(t, requestAPI(f.mux, "GET", path, otherSession, "", ""), "scope"); got != fullScope {
			t.Fatal("consent did not disclose full scope")
		}
		cb := field(t, requestAPI(f.mux, "POST", path, otherSession, "", `{"allow":true}`), "redirect")
		redirect, err := url.Parse(cb)
		if err != nil {
			t.Fatal("invalid callback")
		}
		form := url.Values{
			"client_id": {codexClient}, "grant_type": {"authorization_code"},
			"code": {redirect.Query().Get("code")}, "redirect_uri": {q.Get("redirect_uri")}, "code_verifier": {verifier},
		}
		return readResult[credentials](t, exchange(f.mux, form), 200)
	}
	first := connect()
	if first.Scope != fullScope || first.Refresh == "" || first.Expiry != int64(oauthAccessLifetime.Seconds()) {
		t.Fatal("expected short-lived access and renewable consent")
	}
	agent, err := f.universe.AuthenticateAgent(t.Context(), first.Access, "mcp")
	if err != nil || agent.UserID != owner || !slices.Equal(agent.Scopes, fullOAuthPermissions()) || slices.Contains(agent.Scopes, "read:vault") {
		t.Fatal("wrong account, permissions or audience")
	}
	if storage.PhrasebookEnabled {
		ledger := openTemplateSQLite(t, filepath.Join(t.TempDir(), "ledger.sqlite"), storage.MCPSchema)
		client := accountMCPClient(t, f, ledger)(first.Access)
		result, callErr := client.CallTool(t.Context(), &mcp.CallToolParams{
			Name: "upsert_phrasebook", Arguments: map[string]any{"revision": 0, "idempotencyKey": "initial-book", "fields": map[string]string{"baseLanguageTag": "ru"}},
		})
		closeErr := client.Close()
		if callErr != nil || result == nil || result.IsError || closeErr != nil {
			t.Fatal("full browser consent could not write its account's phrasebook")
		}
		book := "/api/v1/content/phrasebook/phrasebook"
		expectStatus(t, requestAPI(f.mux, "GET", book, otherSession, "", ""), 200)
		expectStatus(t, requestAPI(f.mux, "GET", book, testAPISessionToken, "", ""), 404)
	}
	if _, err := f.db.ExecContext(t.Context(), "UPDATE api_agents SET expires_at=1 WHERE id=?", agent.ID); err != nil {
		t.Fatal(err)
	}
	grants := readResult[[]storage.BrowserAgentGrant](t, requestAPI(f.mux, "GET", "/api/v1/oauth/connections", otherSession, "", ""), 200)
	if len(grants) != 1 || grants[0].ID != agent.ID || grants[0].Scope != fullScope {
		t.Fatal("renewable grant disappeared after access-token expiration")
	}
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+agent.ID, testAPISessionToken, "", ""), 204)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/login/logout", otherSession, "", "{}"), 200)

	// Rebuild the token handler with no remembered authorization codes.
	restarted := http.NewServeMux()
	registerUniverseAPI(restarted, f.universe, f.sessions, nil)
	refresh := url.Values{"client_id": {codexClient}, "grant_type": {"refresh_token"}, "refresh_token": {first.Refresh}}
	refresh.Set("scope", sortScope)
	expectStatus(t, exchange(restarted, refresh), 400)
	refresh.Del("scope")
	fake, err := url.ParseQuery(refresh.Encode())
	if err != nil {
		t.Fatal(err)
	}
	fake.Set("refresh_token", first.Refresh+"0")
	expectStatus(t, exchange(restarted, fake), 400)
	rotated := readResult[credentials](t, exchange(restarted, refresh), 200)
	again := readResult[credentials](t, exchange(restarted, refresh), 200)
	if rotated.Access == first.Access || rotated.Refresh == first.Refresh ||
		rotated.Access != again.Access || rotated.Refresh != again.Refresh {
		t.Fatal("rotation or lost-response retry returned inconsistent credentials")
	}
	current, err := f.universe.AuthenticateAgent(t.Context(), rotated.Access, "mcp")
	if err != nil || current.ID != agent.ID || current.UserID != owner || !slices.Equal(current.Scopes, agent.Scopes) {
		t.Fatal("rotation changed the connection or its scope")
	}
	if _, err := f.universe.AuthenticateAgent(t.Context(), first.Access, "mcp"); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("old access token survived rotation")
	}
	if _, err := f.db.ExecContext(t.Context(), "UPDATE oauth_agent_refresh SET rotated_at=1 WHERE agent_id=?", agent.ID); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, exchange(restarted, refresh), 400)
	refresh.Set("refresh_token", rotated.Refresh)
	expectStatus(t, exchange(restarted, refresh), 400)
	if _, err := f.universe.AuthenticateAgent(t.Context(), rotated.Access, "mcp"); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("refresh replay did not revoke the connection")
	}
}

func TestRevokeAllCodexConnections(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	token, otherToken := randomToken(), randomToken()
	user, other := testAccount(t, f, token), testAccount(t, f, otherToken)
	now := time.Now()
	addGrant := func(owner, id, scope, refresh string, expiry time.Time) {
		t.Helper()
		_, err := f.universe.GrantBrowserAgent(t.Context(), storage.Agent{ID: id, ExpiresAt: expiry.Unix()}, id, refresh,
			storage.Request{UserID: owner, Key: id, Fingerprint: scope})
		if err != nil {
			t.Fatal(err)
		}
	}
	addGrant(user, "full", fullScope, "refresh-full", now.Add(-time.Hour))
	addGrant(user, "sort", sortScope, "", now.Add(time.Hour))
	addGrant(user, "travel", travelScope, "refresh-travel", now.Add(time.Hour))
	addGrant(user, "read", readScope, "refresh-read", now.Add(time.Hour))
	addGrant(other, "other-account", sortScope, "", now.Add(time.Hour))
	addGrant(user, "other-mcp", "custom", "", now.Add(time.Hour))
	const path = "/api/v1/oauth/connections"
	for range 2 {
		expectStatus(t, requestAPI(f.mux, "DELETE", path, token, "", ""), 204)
	}
	if grants := readResult[[]storage.BrowserAgentGrant](t, requestAPI(f.mux, "GET", path, token, "", ""), 200); len(grants) != 0 {
		t.Fatal("account still lists active MCP connections")
	}
	if _, err := f.universe.AuthenticateAgent(t.Context(), "sort", "mcp"); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("document access survived revocation", err)
	}
	if _, err := f.universe.RotateBrowserAgent(t.Context(), "full", fullScope, "", "refresh-full", "new-refresh", "new-access", now, now.Add(time.Hour)); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("full access could still be renewed", err)
	}
	if _, err := f.universe.RotateBrowserAgent(t.Context(), "travel", travelScope, "", "refresh-travel", "new-refresh-2", "new-access-2", now, now.Add(time.Hour)); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("travel access could still be renewed", err)
	}
	if _, err := f.universe.RotateBrowserAgent(t.Context(), "read", readScope, "", "refresh-read", "new-refresh-3", "new-access-3", now, now.Add(time.Hour)); !errors.Is(err, storage.ErrRevoked) {
		t.Fatal("read access could still be renewed", err)
	}
	for _, id := range []string{"other-account", "other-mcp"} {
		if _, err := f.universe.AuthenticateAgent(t.Context(), id, "mcp"); err != nil {
			t.Fatal("unrelated connection was revoked", id, err)
		}
	}
	var audited int
	if err := f.db.QueryRowContext(t.Context(), "SELECT COUNT(*) FROM api_agent_audit WHERE action='revoke'").Scan(&audited); err != nil || audited != 4 {
		t.Fatal("expected one audit record per revoked connection", audited, err)
	}
}

func TestMCPOAuthRefreshRejectsDifferentClientAndUnknownClaudeScope(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	token := randomToken()
	user := testAccount(t, f, token)
	oauth := &mcpOAuth{api: &universeAPI{db: f.universe, sessions: f.sessions}}
	now := f.sessions.now()
	grantID := "0123456789abcdef0123456789abcdef"
	nonce := strings.Repeat("a", 64)
	refreshTok := oauth.refreshToken(grantID, nonce)
	_, err := f.universe.GrantBrowserAgent(
		t.Context(),
		storage.Agent{ID: grantID, Scopes: fullOAuthPermissions(), ExpiresAt: now.Add(time.Hour).Unix()},
		mcpAgentPrefix+strings.Repeat("b", 64),
		refreshTok,
		storage.Request{UserID: user, Key: codexClient + "-" + grantID, Fingerprint: fullScope},
	)
	if err != nil {
		t.Fatal(err)
	}

	// Claude cannot refresh a grant issued to Codex.
	form := url.Values{
		"grant_type":    {"refresh_token"},
		"client_id":     {claudeClient},
		"refresh_token": {refreshTok},
	}
	req := httptest.NewRequest(http.MethodPost, "/api/oauth/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res := httptest.NewRecorder()
	f.mux.ServeHTTP(res, req)
	expectStatus(t, res, http.StatusBadRequest)
	if !strings.Contains(res.Body.String(), `"invalid_grant"`) {
		t.Fatalf("expected invalid_grant, got %s", res.Body.String())
	}

	// Codex can still refresh its own grant.
	form.Set("client_id", codexClient)
	req = httptest.NewRequest(http.MethodPost, "/api/oauth/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res = httptest.NewRecorder()
	f.mux.ServeHTTP(res, req)
	expectStatus(t, res, http.StatusOK)

	// Claude rejects unknown or narrower mismatched scopes on authorization.
	challenge := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	for _, badScope := range []string{"unknown:scope", readScope, travelScope} {
		q := url.Values{
			"response_type":         {"code"},
			"client_id":             {claudeClient},
			"redirect_uri":          {"http://127.0.0.1:4321/callback"},
			"state":                 {"state-1"},
			"code_challenge":        {challenge},
			"code_challenge_method": {"S256"},
			"scope":                 {badScope},
		}
		authReq := httptest.NewRequest(http.MethodGet, "/api/oauth/authorize?"+q.Encode(), nil)
		_, errCode := oauth.authorizationParams(authReq)
		if errCode != "invalid_scope" {
			t.Fatalf("scope %q: got %q, want invalid_scope", badScope, errCode)
		}
	}
}
