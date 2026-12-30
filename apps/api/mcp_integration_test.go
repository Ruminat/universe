package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"universe-api/internal/mcpserver"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type bearerTransport struct{ token string }

func (t bearerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	clone := r.Clone(r.Context())
	clone.Header.Set("Authorization", "Bearer "+t.token)
	return http.DefaultTransport.RoundTrip(clone)
}

func TestMCPReadWriteReplayAndRevocation(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	upstream := httptest.NewServer(f.mux)
	defer upstream.Close()
	agent := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents",
		testAPISessionToken, "mcp-agent", `{"scopes":["read:document","write:document","history:document","rollback:document"],"lifetimeSeconds":600}`), 201)
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "mcp.sqlite"), storage.MCPSchema)
	store := storage.NewMCP(db)
	token := mcpserver.TokenPrefix + strings.Repeat("1", 64)
	owner := storage.MCPPrincipal{ID: "synthetic-owner", Scopes: []string{
		"read:document", "write:document", "history:document", "rollback:document",
	}}
	if err := store.Issue(t.Context(), owner, token, time.Now().Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	handler, err := mcpserver.New(store, mcpserver.Config{
		PublicOrigin: testAPIOrigin, UniverseURL: upstream.URL, UniverseToken: agent.Token,
	})
	if err != nil {
		t.Fatal(err)
	}
	endpoint := httptest.NewServer(handler)
	defer endpoint.Close()
	client := mcp.NewClient(&mcp.Implementation{Name: "integration-test", Version: "1"}, nil)
	session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{
		Endpoint: endpoint.URL + "/mcp", HTTPClient: &http.Client{Transport: bearerTransport{token}},
		DisableStandaloneSSE: true, MaxRetries: -1,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := session.Close(); err != nil {
			t.Error(err)
		}
	}()
	tools, err := session.ListTools(t.Context(), &mcp.ListToolsParams{})
	wantTools := 25
	if storage.PhrasebookEnabled {
		wantTools += 2
	}
	if err != nil || len(tools.Tools) != wantTools {
		t.Fatalf("tool discovery failed: err=%v, got %d tools, want %d", err, len(tools.Tools), wantTools)
	}

	call := func(name string, args any, wantError bool) *mcp.CallToolResult {
		t.Helper()
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError != wantError {
			t.Fatalf("unexpected tool result for %s: %v, result=%v", name, err, result)
		}
		return result
	}
	revision := func(result *mcp.CallToolResult) int64 {
		t.Helper()
		raw, err := json.Marshal(result.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		var rev mcpserver.Revision
		if err := json.Unmarshal(raw, &rev); err != nil || rev.Value <= 0 {
			t.Fatal("expected a positive revision")
		}
		return rev.Value
	}
	doc := map[string]any{"id": "synthetic", "revision": 0, "idempotencyKey": "create-document", "fields": map[string]any{
		"manifest": map[string]any{"path": "test/paper.pdf", "modified": "2042-03-01", "size": 100},
		"metadata": map[string]string{"title": "Synthetic paper"},
		"link":     map[string]string{"path": "test/paper.pdf", "url": "https://drive.google.com/file/d/synthetic/view"},
		"signatures": []map[string]any{{
			"legacyKey": "test/paper.pdf.sig", "canonicalKey": "test/paper.pdf.sig",
			"link": map[string]string{"path": "test/paper.pdf.sig", "url": "https://drive.google.com/file/d/synthetic-signature/view"},
		}},
	}}
	first := revision(call("upsert_document", doc, false))
	if replay := revision(call("upsert_document", doc, false)); replay != first {
		t.Fatal("retry changed revision")
	}
	doc["revision"] = first
	doc["fields"] = map[string]any{"metadata": map[string]string{"title": "Changed"}}
	call("upsert_document", doc, true)
	doc["idempotencyKey"] = "edit-document"
	second := revision(call("upsert_document", doc, false))
	search := call("search_content", map[string]any{"kind": "document", "query": "changed", "limit": 1}, false)
	record, err := json.Marshal(search.StructuredContent)
	if err != nil || !strings.Contains(string(record), "synthetic-signature/view") ||
		!strings.Contains(string(record), `"sigs":["test/paper.pdf.sig"]`) {
		t.Fatalf("document signature missing from the current record: %s, %v", record, err)
	}
	lookup := map[string]any{"kind": "document", "id": "synthetic"}
	call("content_history", lookup, false)
	restored := revision(call("rollback_content", map[string]any{
		"kind": "document", "id": "synthetic", "revision": second, "targetRevision": first, "idempotencyKey": "restore",
	}, false))
	if restored <= second {
		t.Fatal("rollback must create a new revision")
	}
	call("rollback_content", map[string]any{
		"kind": "document", "id": "synthetic", "revision": restored, "targetRevision": 0, "idempotencyKey": "restore-absence",
	}, false)
	missing := requestAPI(f.mux, "GET", "/api/v1/content/document/synthetic", testAPISessionToken, "", "")
	if missing.Code != http.StatusNotFound {
		t.Fatalf("rolled-back document returned HTTP %d", missing.Code)
	}
	call("get_content", map[string]any{"kind": "trip", "id": "private"}, true)
	call("list_content", map[string]any{"kind": "vault"}, true)
	if err := store.Revoke(t.Context(), owner.ID); err != nil {
		t.Fatal(err)
	}
	_, err = session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_content", Arguments: lookup})
	if err == nil {
		t.Fatal("revoked MCP credential could still read")
	}
}

func TestMCPDelegatesOnlyToTheGrantAccount(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "mcp.sqlite"), storage.MCPSchema)
	testMCPDelegatesOnlyToTheGrantAccount(t, f, db)
}

func testMCPDelegatesOnlyToTheGrantAccount(t *testing.T, f universeFixture, db *sql.DB) {
	t.Helper()
	const otherSession = "synthetic-other-mcp-session"
	otherID := testAccount(t, f, otherSession)
	issue := func(session string) struct {
		storage.Agent
		Token string
	} {
		t.Helper()
		return readResult[struct {
			storage.Agent
			Token string
		}](t, requestAPI(f.mux, "POST", "/api/v1/agents", session, "same-grant-key",
			`{"audience":"mcp","scopes":["read:document","write:document"],"lifetimeSeconds":600}`), 201)
	}
	owner, other := issue(testAPISessionToken), issue(otherSession)
	if owner.Token == other.Token || owner.ID == other.ID || other.UserID != otherID || issue(otherSession).Token != other.Token {
		t.Fatal("grant issuance or retry did not isolate accounts")
	}
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/mcp-grant", other.Token, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/document", other.Token, "", ""), 401)
	loopbackRequest := func(path, token string) *httptest.ResponseRecorder {
		request := httptest.NewRequest("GET", path, nil)
		request.RemoteAddr = "127.0.0.1:18093"
		request.Header.Set("Authorization", "Bearer "+token)
		response := httptest.NewRecorder()
		f.mux.ServeHTTP(response, request)
		return response
	}
	delegated := readResult[struct{ Delegation string }](t,
		loopbackRequest("/internal/v1/mcp-grant?scope=read:document", other.Token), 200).Delegation
	expectStatus(t, loopbackRequest("/internal/v1/content/document", delegated), 200)
	expectStatus(t, loopbackRequest("/internal/v1/content/trip", delegated), 403)

	connect := accountMCPClient(t, f, db)
	a, b := connect(owner.Token), connect(other.Token)
	defer func() {
		if err := a.Close(); err != nil {
			t.Error(err)
		}
		if err := b.Close(); err != nil {
			t.Error(err)
		}
	}()
	call := func(session *mcp.ClientSession, name string, args any, denied bool) string {
		t.Helper()
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError != denied {
			t.Fatalf("unexpected result for %s: %v", name, err)
		}
		data, err := json.Marshal(result.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	document := func(title string) map[string]any {
		return map[string]any{"id": "shared", "revision": 0, "idempotencyKey": "same-operation-key", "fields": map[string]any{
			"manifest": map[string]any{"path": "test/paper.pdf", "modified": "2042-03-01", "size": 100},
			"metadata": map[string]string{"title": title},
		}}
	}
	createdA := call(a, "upsert_document", document("Owner synthetic"), false)
	createdB := call(b, "upsert_document", document("Other synthetic"), false)
	if createdA == createdB || call(b, "upsert_document", document("Other synthetic"), false) != createdB {
		t.Fatal("MCP retries crossed accounts or advanced the revision")
	}
	if _, err := db.ExecContext(t.Context(), "UPDATE operations SET status='pending', result_revision=NULL WHERE user_id=?", otherID); err != nil {
		t.Fatal(err)
	}
	if call(b, "upsert_document", document("Other synthetic"), false) != createdB {
		t.Fatal("retry after a lost acknowledgement changed the Universe revision")
	}
	lookup := map[string]any{"kind": "document", "id": "shared"}
	if result := call(a, "get_content", lookup, false); !strings.Contains(result, "Owner synthetic") || strings.Contains(result, "Other synthetic") {
		t.Fatal("owner read returned another account's content")
	}
	if result := call(b, "get_content", lookup, false); !strings.Contains(result, "Other synthetic") || strings.Contains(result, "Owner synthetic") {
		t.Fatal("other account read returned the owner's content")
	}
	call(b, "get_content", map[string]any{"kind": "trip", "id": "private"}, true)
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+other.ID, testAPISessionToken, "", ""), 204)
	call(b, "get_content", lookup, false)
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+other.ID, otherSession, "", ""), 204)
	expectStatus(t, loopbackRequest("/internal/v1/content/document", delegated), 401)
	if _, err := b.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_content", Arguments: lookup}); err == nil {
		t.Fatal("revoked MCP bearer was accepted")
	}
	call(a, "get_content", lookup, false)
}

func accountMCPClient(t *testing.T, f universeFixture, db *sql.DB) func(string) *mcp.ClientSession {
	t.Helper()
	upstream := httptest.NewServer(f.mux)
	t.Cleanup(upstream.Close)
	handler, err := mcpserver.New(storage.NewMCP(db), mcpserver.Config{PublicOrigin: testAPIOrigin, UniverseURL: upstream.URL})
	if err != nil {
		t.Fatal(err)
	}
	endpoint := httptest.NewServer(handler)
	t.Cleanup(endpoint.Close)
	return func(token string) *mcp.ClientSession {
		t.Helper()
		client := mcp.NewClient(&mcp.Implementation{Name: "integration-test", Version: "1"}, nil)
		session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{
			Endpoint: endpoint.URL + "/mcp", HTTPClient: &http.Client{Transport: bearerTransport{token}},
			DisableStandaloneSSE: true, MaxRetries: -1,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		return session
	}
}
