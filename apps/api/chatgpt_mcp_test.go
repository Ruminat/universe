package main

import (
	"encoding/base64"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestChatGPTAuthorizationErrors(t *testing.T) {
	t.Setenv("UNIVERSE_CHATGPT_CLIENT_SECRET", randomToken())
	f := testUniverse(t)
	q, _ := sortAuthRequest()
	q.Set("client_id", chatGPTClient)
	q.Set("redirect_uri", chatGPTCallback)
	q.Set("scope", readScope)
	q.Set("state", "original + state=&value")

	for _, tc := range []struct{ field, value, code string }{
		{"scope", fullScope, "invalid_scope"},
		{"code_challenge_method", "plain", "invalid_request"},
		{"code_challenge", "", "invalid_request"},
		{"resource", "", "invalid_target"},
		{"resource", testAPIOrigin + "/other", "invalid_target"},
	} {
		t.Run(tc.field+"="+tc.value, func(t *testing.T) {
			bad := maps.Clone(q)
			bad.Set(tc.field, tc.value)
			resp := requestWithHeaders(f.mux, "GET", "/api/oauth/authorize?"+bad.Encode(), "", nil)
			expectStatus(t, resp, http.StatusFound)
			result := url.Values{"error": {tc.code}, "iss": {testAPIOrigin}, "state": {q.Get("state")}}
			if got := resp.Header().Get("Location"); got != chatGPTCallback+"?"+result.Encode() {
				t.Fatalf("incorrect authorization error callback %q", got)
			}

			consent := requestAPI(f.mux, "GET", "/api/v1/oauth/consent?"+bad.Encode(), testAPISessionToken, "", "")
			if body := readResult[map[string]string](t, consent, http.StatusBadRequest); body["error"] != tc.code || consent.Header().Get("Location") != "" {
				t.Fatalf("expected a local consent error %q", tc.code)
			}
		})
	}

	q.Set("code_challenge_method", "plain")
	for _, tc := range []struct {
		field  string
		values []string
	}{
		{"client_id", []string{"unknown"}},
		{"redirect_uri", []string{"http://localhost:3000/callback"}},
		{"redirect_uri", []string{chatGPTCallback, chatGPTCallback}},
		{"state", []string{"first", "second"}},
		{"state", []string{""}},
		{"state", []string{strings.Repeat("s", 513)}},
	} {
		bad := maps.Clone(q)
		bad[tc.field] = tc.values
		resp := requestWithHeaders(f.mux, "GET", "/api/oauth/authorize?"+bad.Encode(), "", nil)
		expectStatus(t, resp, http.StatusBadRequest)
		if resp.Header().Get("Location") != "" {
			t.Fatalf("redirected despite invalid %s", tc.field)
		}
	}
}

func TestChatGPTOAuthAndTravelTools(t *testing.T) {
	secret := randomToken()
	t.Setenv("UNIVERSE_CHATGPT_CLIENT_SECRET", secret)
	f := testUniverse(t)
	owner := testAccount(t, f, "travel-session")
	ctx := t.Context()
	resource := testAPIOrigin + "/mcp"
	metadata := readResult[struct {
		AuthMethods []string `json:"token_endpoint_auth_methods_supported"`
		Scopes      []string `json:"scopes_supported"`
	}](t, requestWithHeaders(f.mux, "GET", "/api/oauth/metadata", "", nil), 200)
	if !slices.Contains(metadata.AuthMethods, "client_secret_basic") || !slices.Contains(metadata.AuthMethods, "client_secret_post") || !slices.Contains(metadata.Scopes, travelScope) {
		t.Fatal("incomplete client registration metadata")
	}
	protected := readResult[struct {
		Resource string
		Scopes   []string `json:"scopes_supported"`
	}](t, requestWithHeaders(f.mux, "GET", "/api/oauth/resource", "", nil), 200)
	if protected.Resource != resource || !slices.Contains(protected.Scopes, travelScope) {
		t.Fatal("missing travel resource")
	}
	q, verifier := sortAuthRequest()
	q.Set("client_id", chatGPTClient)
	q.Set("scope", fullScope+" "+travelScope) // Discovery cached by travel-only clients.
	q.Set("redirect_uri", chatGPTCallback)
	consent := "/api/v1/oauth/consent?" + q.Encode()
	if scope := field(t, requestAPI(f.mux, "GET", consent, "travel-session", "", ""), "scope"); scope != travelScope {
		t.Fatal("consent did not disclose only travel reads")
	}
	redirect, err := url.Parse(field(t, requestAPI(f.mux, "POST", consent, "travel-session", "", `{"allow":true}`), "redirect"))
	if err != nil || redirect.Scheme+"://"+redirect.Host+redirect.Path != chatGPTCallback || redirect.Query().Get("iss") != testAPIOrigin || redirect.Query().Get("state") != q.Get("state") {
		t.Fatal("invalid authorization response")
	}
	form := url.Values{"client_id": {chatGPTClient}, "grant_type": {"authorization_code"}, "code": {redirect.Query().Get("code")}, "code_verifier": {verifier}, "redirect_uri": {chatGPTCallback}, "resource": {resource}}
	exchange := func(form url.Values, basic string) *httptest.ResponseRecorder {
		headers := map[string]string{"Content-Type": "application/x-www-form-urlencoded", "Authorization": basic}
		return requestWithHeaders(f.mux, "POST", "/api/oauth/token", form.Encode(), headers)
	}
	expectStatus(t, exchange(form, ""), 400)
	basic := "Basic " + base64.StdEncoding.EncodeToString([]byte(chatGPTClient+":"+secret))
	unauthorized := exchange(form, "Basic "+base64.StdEncoding.EncodeToString([]byte(chatGPTClient+":wrong")))
	expectStatus(t, unauthorized, 401)
	if !strings.HasPrefix(unauthorized.Header().Get("WWW-Authenticate"), "Basic ") {
		t.Fatal("missing credential challenge")
	}
	bad := maps.Clone(form)
	bad.Set("code_verifier", randomToken())
	expectStatus(t, exchange(bad, basic), 400)
	bad = maps.Clone(form)
	bad.Set("client_id", codexClient)
	expectStatus(t, exchange(bad, ""), 400)
	form.Del("client_id")
	type credentials struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Scope   string
	}
	first := readResult[credentials](t, exchange(form, basic), 200)
	if first.Scope != travelScope || first.Refresh == "" {
		t.Fatal("invalid issued profile")
	}
	expectStatus(t, exchange(form, basic), 400)
	refresh := url.Values{"client_id": {chatGPTClient}, "client_secret": {secret}, "grant_type": {"refresh_token"}, "refresh_token": {first.Refresh}, "resource": {resource}, "scope": {fullScope}}
	expectStatus(t, exchange(refresh, ""), 400)
	refresh.Del("scope")
	refresh.Set("resource", testAPIOrigin+"/other")
	expectStatus(t, exchange(refresh, ""), 400)
	refresh.Del("resource") // The original grant fixes the only allowed audience.
	otherClient := maps.Clone(refresh)
	otherClient.Set("client_id", codexClient)
	otherClient.Del("client_secret")
	expectStatus(t, exchange(otherClient, ""), 400)
	rotated := readResult[credentials](t, exchange(refresh, ""), 200)
	agent, err := f.universe.AuthenticateAgent(ctx, rotated.Access, "mcp")
	if err != nil || agent.UserID != owner || !agent.TravelReadOnly || !slices.Equal(agent.Scopes, []string{"read:trip", "read:event"}) || rotated.Scope != travelScope || rotated.Refresh == first.Refresh || rotated.Access == first.Access {
		t.Fatal("rotation did not preserve owner and read-only profile")
	}
	for _, scope := range []string{"write:trip", "rollback:event", "history:trip", "read:medicine"} {
		req := httptest.NewRequest("GET", "/internal/v1/mcp-grant?scope="+scope, nil)
		req.RemoteAddr = "127.0.0.1:18093"
		req.Header.Set("Authorization", "Bearer "+rotated.Access)
		rec := httptest.NewRecorder()
		f.mux.ServeHTTP(rec, req)
		expectStatus(t, rec, http.StatusForbidden)
	}
	checkTravelTools(t, f, rotated.Access)
	grants := readResult[[]storage.BrowserAgentGrant](t, requestAPI(f.mux, "GET", "/api/v1/oauth/connections", "travel-session", "", ""), 200)
	if len(grants) != 1 || grants[0].Scope != travelScope || grants[0].ID != agent.ID {
		t.Fatal("travel connection missing in owner settings")
	}
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+agent.ID, testAPISessionToken, "", ""), 204)
	if _, err := f.universe.AuthenticateAgent(ctx, rotated.Access, "mcp"); err != nil {
		t.Fatal("other account revocation affected travel grant")
	}
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/oauth/connections", "travel-session", "", ""), 204)
	if _, err := f.universe.AuthenticateAgent(ctx, rotated.Access, "mcp"); err == nil {
		t.Fatal("revoked access token accepted")
	}
	refresh.Set("refresh_token", rotated.Refresh)
	expectStatus(t, exchange(refresh, ""), 400)
}

func checkTravelTools(t *testing.T, f universeFixture, token string) {
	t.Helper()
	const path = "/api/v1/content/event/stay"
	stay := func(session, address string, revision int64) int64 {
		t.Helper()
		body := `{"revision":` + strconv.FormatInt(revision, 10) + `,"fields":{"tripId":"test-trip","item":{"kind":"hotel","date":"2026-12-06","to":"2026-12-07","name":"Test Inn","note":"` + address + `"}}}`
		return readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", path, session, "stay-"+strconv.FormatInt(revision, 10), body), 200)["revision"]
	}
	for _, session := range []string{"travel-session", testAPISessionToken} {
		expectStatus(t, requestAPI(f.mux, "PATCH", "/api/v1/content/trip/test-trip", session, "trip", `{"revision":0,"fields":{"title":"Test Trip","from":"2026-12-06","to":null,"summary":"Synthetic"}}`), 200)
	}
	rev := stay("travel-session", "Original Address", 0)
	stay(testAPISessionToken, "Other Account Address", 0)
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "mcp.sqlite"), storage.MCPSchema)
	session := accountMCPClient(t, f, db)(token)
	defer func() {
		if err := session.Close(); err != nil {
			t.Error(err)
		}
	}()
	tools, err := session.ListTools(t.Context(), nil)
	if err != nil || len(tools.Tools) != 3 {
		t.Fatal("expected three itinerary read tools", err)
	}
	for _, tool := range tools.Tools {
		if !slices.Contains([]string{"get_content", "list_content", "search_content"}, tool.Name) || tool.Annotations == nil || !tool.Annotations.ReadOnlyHint || tool.Annotations.OpenWorldHint == nil || *tool.Annotations.OpenWorldHint || tool.Description == "" || tool.OutputSchema == nil || !strings.Contains(jsonBody(t, tool.InputSchema), `"enum":["trip","event"]`) || !strings.Contains(jsonBody(t, tool.Meta), travelScope) {
			t.Fatalf("invalid descriptor for %s", tool.Name)
		}
	}
	stay("travel-session", "Updated Address", rev)
	checkTravelPagination(t, f, session)
	for name, args := range map[string]map[string]any{
		"list_content": {"kind": "event", "tripId": "test-trip"}, "search_content": {"kind": "event", "query": "Test Inn"}, "get_content": {"kind": "event", "id": "stay"},
	} {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError {
			t.Fatalf("%s failed: %v", name, err)
		}
		body := jsonBody(t, result.StructuredContent)
		if !strings.Contains(body, "Updated Address") || strings.Contains(body, "Other Account Address") {
			t.Fatalf("%s returned incorrect address", name)
		}
	}
	for _, call := range []mcp.CallToolParams{
		{Name: "upsert_trip", Arguments: map[string]any{"id": "test-trip", "revision": rev, "idempotencyKey": "readonly", "fields": map[string]any{"title": "Change"}}},
		{Name: "rollback_content", Arguments: map[string]any{"kind": "document", "id": "doc", "revision": 1, "targetRevision": 0, "idempotencyKey": "readonly-remove"}},
		{Name: "get_content", Arguments: map[string]any{"kind": "medicine", "id": "medicine"}},
	} {
		if result, err := session.CallTool(t.Context(), &call); err == nil && !result.IsError {
			t.Fatalf("read-only grant executed %s", call.Name)
		}
	}
}

func checkTravelPagination(t *testing.T, f universeFixture, session *mcp.ClientSession) {
	t.Helper()
	for index := range 10 {
		id := "test-trip-" + strconv.Itoa(index)
		expectStatus(t, requestAPI(f.mux, "PATCH", "/api/v1/content/trip/"+id, "travel-session", id,
			`{"revision":0,"fields":{"title":"Test Trip","from":"2026-12-06","to":null,"summary":"Synthetic"}}`), 200)
	}
	for _, tool := range []string{"list_content", "search_content"} {
		args := map[string]any{"kind": "trip", "limit": 20}
		if tool == "search_content" {
			args["query"] = "Test Trip"
		}
		readPage := func() (int, string) {
			t.Helper()
			result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: tool, Arguments: args})
			if err != nil || result.IsError {
				t.Fatalf("%s rejected the requested page size: %v", tool, err)
			}
			var page struct {
				Items      []json.RawMessage
				NextCursor string
			}
			if err := json.Unmarshal([]byte(jsonBody(t, result.StructuredContent)), &page); err != nil {
				t.Fatal(err)
			}
			return len(page.Items), page.NextCursor
		}
		firstCount, cursor := readPage()
		if firstCount != 10 || cursor == "" {
			t.Fatalf("%s returned %d items and an invalid cursor for the first page", tool, firstCount)
		}
		args["cursor"] = cursor
		if count, next := readPage(); count != 1 || next != "" {
			t.Fatalf("%s returned %d items or another cursor on the last page", tool, count)
		}
	}
}
