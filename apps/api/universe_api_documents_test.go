package main

import (
	"strings"
	"testing"
	"universe-api/internal/storage"
)

func TestUniverseAPIContentHistoryAndReplay(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	doc := "/api/v1/content/document/example"
	create := `{"revision":0,"sortOrder":3,"fields":{"manifest":{"path":"synthetic/paper.pdf","size":42,"modified":"2026-01-01"},"metadata":{"title":"СИНТЕТИЧЕСКИЙ документ","gist":"Initial"},"link":{"path":"synthetic/paper.pdf","url":"https://drive.google.com/file/d/synthetic/view"}}}`
	first := readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "doc-create", create), 200)["revision"]
	if first <= 0 {
		t.Fatal("missing create revision")
	}
	w := requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "doc-create", create)
	if raw := readResult[map[string]int64](t, w, 200); raw["revision"] != first {
		t.Fatal("replay changed revision")
	}
	expectStatus(t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "doc-create", create+" "), 409)
	expectStatus(t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "another-key", create), 409)
	expectStatus(t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "", create), 400)
	alias := readResult[map[string]string](t, requestAPI(f.mux, "POST", "/api/v1/document-alias", testAPISessionToken, "", `{"key":"synthetic/paper.pdf"}`), 200)
	if alias["id"] != "example" {
		t.Fatal("document alias was not resolved")
	}
	search := readResult[struct{ Items []contentRecord }](t, requestAPI(f.mux, "POST", "/api/v1/search", testAPISessionToken, "", `{"q":"сИнТеТиЧеСкИй"}`), 200)
	if len(search.Items) != 1 || search.Items[0].ID != "example" {
		t.Fatal("Unicode search missed synthetic document")
	}
	edit := jsonBody(t, map[string]any{"revision": first, "fields": map[string]any{"metadata": map[string]string{"title": "Edited"}}})
	second := readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "doc-edit", edit), 200)["revision"]
	record := readResult[contentRecord](t, requestAPI(f.mux, "GET", doc, testAPISessionToken, "", ""), 200)
	if record.Revision != second || !strings.Contains(string(record.Body), "Initial") || !strings.Contains(string(record.Body), "Edited") {
		t.Fatal("partial update lost existing metadata")
	}
	entries := readResult[struct {
		Items      []storage.HistoryEntry
		NextBefore int64
	}](t,
		requestAPI(f.mux, "GET", doc+"/history?limit=1", testAPISessionToken, "", ""), 200)
	if len(entries.Items) != 1 || entries.Items[0].Revision != second || entries.NextBefore != second {
		t.Fatal("history is missing its cursor")
	}
	undo := jsonBody(t, map[string]int64{"revision": second, "targetRevision": first})
	third := readResult[map[string]int64](t, requestAPI(f.mux, "POST", doc+"/rollback", testAPISessionToken, "doc-rollback", undo), 200)["revision"]
	restored := readResult[contentRecord](t, requestAPI(f.mux, "GET", doc, testAPISessionToken, "", ""), 200)
	if restored.Revision != third || third <= second || !strings.Contains(string(restored.Body), "Initial") || strings.Contains(string(restored.Body), "Edited") {
		t.Fatal("rollback did not restore the saved version")
	}
	remove := jsonBody(t, map[string]int64{"revision": third, "targetRevision": 0})
	deletion := readResult[map[string]int64](t, requestAPI(f.mux, "POST", doc+"/rollback", testAPISessionToken, "doc-remove", remove), 200)["revision"]
	expectStatus(t, requestAPI(f.mux, "GET", doc, testAPISessionToken, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "PATCH", doc, testAPISessionToken, "old-retry", create), 409)
	reinstate := jsonBody(t, map[string]int64{"revision": deletion, "targetRevision": third})
	expectStatus(t, requestAPI(f.mux, "POST", doc+"/rollback", testAPISessionToken, "doc-reinstate", reinstate), 200)
}

func TestDocumentReadsAreScopedToSessionAccount(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	ctx := t.Context()
	owner := f.sessions.ownerID
	const otherToken = "synthetic-other-session"
	other := testAccount(t, f, otherToken)
	for _, doc := range []struct {
		user, id, title string
	}{
		{owner, "shared-id", "Owner's document"},
		{other, "shared-id", "Other account's document"},
		{owner, "owner-only", "Owner's private document"},
		{other, "other-only", "Other account's private document"},
	} {
		if _, err := f.db.ExecContext(ctx, `INSERT INTO content_items(user_id, kind, id, sort_order, body, revision)
			VALUES (?, 'document', ?, 0, json_object('title', ?), 1)`, doc.user, doc.id, doc.title); err != nil {
			t.Fatal(err)
		}
	}
	const documents = "/api/v1/content/document"
	for _, account := range []struct {
		token, user, title, own, foreign string
	}{
		{testAPISessionToken, owner, "Owner's document", "owner-only", "other-only"},
		{otherToken, other, "Other account's document", "other-only", "owner-only"},
	} {
		session := readResult[struct {
			Authenticated bool
			UserID        string
		}](t, requestAPI(f.mux, "GET", "/api/login/session", account.token, "", ""), 200)
		if !session.Authenticated || session.UserID != account.user {
			t.Fatal("session did not identify its account")
		}
		shared := readResult[contentRecord](t, requestAPI(f.mux, "GET", documents+"/shared-id", account.token, "", ""), 200)
		if !strings.Contains(string(shared.Body), account.title) {
			t.Fatal("shared ID returned another account's document")
		}
		expectStatus(t, requestAPI(f.mux, "GET", documents+"/"+account.foreign, account.token, "", ""), 404)
		list := readResult[struct {
			Items []contentRecord
			Next  string `json:"nextCursor"`
		}](t, requestAPI(f.mux, "GET", documents+"?limit=1", account.token, "", ""), 200)
		if len(list.Items) != 1 || list.Items[0].ID != account.own || list.Next == "" {
			t.Fatal("first page did not contain exactly the account's first document")
		}
		second := readResult[struct{ Items []contentRecord }](t, requestAPI(f.mux, "GET", documents+"?cursor="+list.Next, account.token, "", ""), 200)
		if len(second.Items) != 1 || second.Items[0].ID != "shared-id" || !strings.Contains(string(second.Items[0].Body), account.title) {
			t.Fatal("next page escaped the account")
		}
	}

	expectStatus(t, requestAPI(f.mux, "GET", "/api/auth", otherToken, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/content/document", otherToken, "", ""), 401)
	expectStatus(t, loginRequest(f.sessions, "logout-all", `{}`, testAPISessionToken, ""), 200)
	expectStatus(t, requestAPI(f.mux, "GET", documents, testAPISessionToken, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", documents, otherToken, "", ""), 200)
}

func TestDocumentMutationsAreScopedToSessionAccount(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-document-writer"
	testAccount(t, f, otherToken)

	const doc = "/api/v1/content/document/shared"
	const path = "synthetic/shared.pdf"
	create := func(title string) string {
		return jsonBody(t, map[string]any{
			"revision": 0, "sortOrder": 2,
			"fields": map[string]any{
				"manifest": map[string]any{"path": path, "size": 42, "modified": "2026-01-01"},
				"metadata": map[string]string{"title": title},
			},
		})
	}
	write := func(method, endpoint, token, key, body string) int64 {
		t.Helper()
		return readResult[map[string]int64](t, requestAPI(f.mux, method, endpoint, token, key, body), 200)["revision"]
	}
	ownerBody, otherBody := create("Owner synthetic"), create("Other synthetic")
	ownerRev := write("PATCH", doc, testAPISessionToken, "same-create", ownerBody)
	otherRev := write("PATCH", doc, otherToken, "same-create", otherBody)
	if ownerRev <= 0 || otherRev <= ownerRev ||
		write("PATCH", doc, otherToken, "same-create", otherBody) != otherRev ||
		write("PATCH", doc, testAPISessionToken, "same-create", ownerBody) != ownerRev {
		t.Fatal("document replay escaped the account or changed the revision")
	}
	for _, account := range []struct {
		token string
		rev   int64
	}{{testAPISessionToken, ownerRev}, {otherToken, otherRev}} {
		history := readResult[struct{ Items []storage.HistoryEntry }](t, requestAPI(f.mux, "GET", doc+"/history", account.token, "", ""), 200)
		if len(history.Items) != 1 || history.Items[0].Revision != account.rev {
			t.Fatal("history contained a different account's revision")
		}
		alias := readResult[map[string]string](t, requestAPI(f.mux, "POST", "/api/v1/document-alias", account.token, "", `{"key":"`+path+`"}`), 200)
		if alias["id"] != "shared" {
			t.Fatal("own document alias did not resolve")
		}
	}
	searched := readResult[struct{ Items []contentRecord }](t,
		requestAPI(f.mux, "POST", "/api/v1/search", otherToken, "", `{"q":"Owner synthetic"}`), 200)
	if len(searched.Items) != 0 {
		t.Fatal("document search returned the owner's record")
	}

	rollbackBody := func(revision, target int64) string {
		return jsonBody(t, map[string]int64{"revision": revision, "targetRevision": target})
	}
	expectStatus(t, requestAPI(f.mux, "POST", doc+"/rollback", otherToken, "rollback", rollbackBody(otherRev, ownerRev)), 404)
	deleted := write("POST", doc+"/rollback", otherToken, "rollback", rollbackBody(otherRev, 0))
	expectStatus(t, requestAPI(f.mux, "GET", doc, otherToken, "", ""), 404)
	owner := readResult[contentRecord](t, requestAPI(f.mux, "GET", doc, testAPISessionToken, "", ""), 200)
	if owner.Revision != ownerRev || !strings.Contains(string(owner.Body), "Owner synthetic") {
		t.Fatal("rolling back a document changed the other account")
	}
	restored := write("POST", doc+"/rollback", otherToken, "restore", rollbackBody(deleted, otherRev))
	other := readResult[contentRecord](t, requestAPI(f.mux, "GET", doc, otherToken, "", ""), 200)
	if other.Revision != restored || !strings.Contains(string(other.Body), "Other synthetic") {
		t.Fatal("rollback did not restore the account's own document")
	}
}

func TestUniverseAPIInlineSourcesAreScopedToAccounts(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-source-reader"
	other := testAccount(t, f, otherToken)
	owner := f.sessions.ownerID
	_, err := f.db.ExecContext(t.Context(), `INSERT INTO import_sources(user_id, path, data) VALUES
		(?, 'inline/example.astro', ?), (?, 'server/only-synthetic', ?), (?, 'data/docs.json', ?)`,
		owner, []byte("<p>Synthetic note</p>"), owner, []byte("must stay private"), owner, []byte(`{"source":"synthetic owner path"}`))
	if err != nil {
		t.Fatal(err)
	}
	result := readResult[struct{ Items []string }](t,
		requestAPI(f.mux, "GET", "/api/v1/inline-sources", testAPISessionToken, "", ""), 200)
	if len(result.Items) != 1 || result.Items[0] != "inline/example.astro" {
		t.Fatal("unexpected inline source listing")
	}
	source := readResult[map[string]string](t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", testAPISessionToken, "",
		`{"path":"inline/example.astro"}`), 200)
	if source["text"] != "<p>Synthetic note</p>" {
		t.Fatal("inline source changed")
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", otherToken, "", `{"path":"inline/example.astro"}`), 404)
	source = readResult[map[string]string](t, requestAPI(f.mux, "GET", "/api/v1/document-source", otherToken, "", ""), 200)
	if source["source"] != "" {
		t.Fatal("document source exposed another account's imported path")
	}
	if _, err := f.db.ExecContext(t.Context(), "INSERT INTO import_sources(user_id, path, data) VALUES (?, 'inline/example.astro', ?)",
		other, []byte("<p>Other account</p>")); err != nil {
		t.Fatal(err)
	}
	source = readResult[map[string]string](t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", otherToken, "", `{"path":"inline/example.astro"}`), 200)
	if source["text"] != "<p>Other account</p>" {
		t.Fatal("matching paths returned the wrong account's content")
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", testAPISessionToken, "", `{"path":"server/only-synthetic"}`), 400)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", testAPISessionToken, "", `{"path":"inline/../server/only-synthetic"}`), 400)
	grant := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "inline-agent",
		`{"scopes":["read:medicine","read:document"],"lifetimeSeconds":600}`), 201)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/inline-sources", grant.Token, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/inline-sources", grant.Token, "", `{"path":"inline/example.astro"}`), 401)
}
