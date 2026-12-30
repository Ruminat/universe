package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"reflect"
	"testing"
	"universe-api/internal/storage"
)

func TestContentSummaryFollowsAccountChanges(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const endpoint = "/api/v1/content-summary"
	const document = "/api/v1/content/document/cache-example"
	const otherToken = "synthetic-summary-account"
	testAccount(t, f, otherToken)
	expectStatus(t, requestAPI(f.mux, "GET", endpoint, "", "", ""), http.StatusUnauthorized)

	summary := func(token string) map[storage.ContentKind]storage.ContentKindSummary {
		t.Helper()
		response := requestAPI(f.mux, "GET", endpoint, token, "", "")
		if got := response.Header().Get("Cache-Control"); got != "private, no-store" {
			t.Fatalf("cache-control: %q", got)
		}
		return readResult[struct {
			Kinds map[storage.ContentKind]storage.ContentKindSummary
		}](t, response, http.StatusOK).Kinds
	}
	write := func(method, endpoint, key, body string) int64 {
		t.Helper()
		return readResult[map[string]int64](t, requestAPI(f.mux, method, endpoint, testAPISessionToken, key, body), http.StatusOK)["revision"]
	}
	if len(summary(testAPISessionToken)) != 0 {
		t.Fatal("new account summary is populated")
	}
	created := write("PATCH", document, "summary-create", `{"revision":0,"fields":{"manifest":{"path":"fixtures/file.pdf","modified":"2026-01-01","size":10}}}`)
	first := summary(testAPISessionToken)[storage.Document]
	if first.Count != 1 || first.CardCount != 1 || len(first.Items) != 1 || first.LastUpdated == 0 || first.Version == "" {
		t.Fatalf("invalid first summary: %+v", first)
	}
	record := readResult[contentRecord](t, requestAPI(f.mux, "GET", document, testAPISessionToken, "", ""), http.StatusOK)
	if record.Version == "" || record.Version != first.Items[0].Version {
		t.Fatal("record version did not match the summary")
	}

	lookup := func(token string, ids []string, status int) []contentRecord {
		t.Helper()
		response := requestAPI(f.mux, "POST", "/api/v1/content/document/lookup", token, "", jsonBody(t, map[string]any{"ids": ids}))
		if status != http.StatusOK {
			expectStatus(t, response, status)
			return nil
		}
		return readResult[struct{ Items []contentRecord }](t, response, status).Items
	}
	if items := lookup(testAPISessionToken, []string{"missing", "cache-example"}, http.StatusOK); len(items) != 1 || items[0].Version != record.Version {
		t.Fatal("lookup returned the wrong records")
	}
	if items := lookup(otherToken, []string{"cache-example"}, http.StatusOK); len(items) != 0 {
		t.Fatal("lookup crossed account boundaries")
	}
	lookup(testAPISessionToken, make([]string, 51), http.StatusBadRequest)
	lookup(testAPISessionToken, nil, http.StatusBadRequest)

	const secondDocument = "/api/v1/content/document/cache-second"
	write("PATCH", secondDocument, "summary-second", `{"revision":0,"sortOrder":1,"fields":{"manifest":{"path":"fixtures/second.pdf","modified":"2026-01-01","size":10}}}`)
	updated := write("PATCH", document, "summary-update", jsonBody(t, map[string]any{
		"revision": created, "fields": map[string]any{"metadata": map[string]string{"title": "Changed"}},
	}))
	second := summary(testAPISessionToken)[storage.Document]
	if second.Version == first.Version || second.Count != 2 || second.CardCount != 1 ||
		second.Items[0].ID != first.Items[0].ID || second.Items[0].Version == record.Version || second.LastUpdated < first.LastUpdated {
		t.Fatalf("update did not invalidate the edited record: %+v", second)
	}
	nextRev := write("PATCH", document, "summary-no-change", jsonBody(t, map[string]any{
		"revision": updated, "fields": map[string]any{"metadata": map[string]string{"title": "Changed"}},
	}))
	if same := summary(testAPISessionToken)[storage.Document]; nextRev <= updated || same.Version != second.Version || same.Items[0].Version != second.Items[0].Version {
		t.Fatal("writing the same body should advance revision and preserve its cache version")
	}

	if len(summary(otherToken)) != 0 {
		t.Fatal("summary crossed account boundaries")
	}
	write("POST", document+"/rollback", "summary-delete", jsonBody(t, map[string]int64{"revision": nextRev, "targetRevision": 0}))
	final := summary(testAPISessionToken)[storage.Document]
	if final.Count != 1 || final.CardCount != 1 || final.Version == second.Version || len(final.Items) != 1 || !reflect.DeepEqual(final.Items[0], second.Items[1]) {
		t.Fatalf("deletion did not preserve the remaining record: %+v", final)
	}
	if _, err := f.db.ExecContext(t.Context(), `INSERT INTO content_items (user_id, kind, id, sort_order, body, revision)
		SELECT id, 'catalog', 'legacy', 0, '{}', 1 FROM users WHERE legacy_owner = 1`); err != nil {
		t.Fatal(err)
	}
	if !summary(testAPISessionToken)[storage.Catalog].Invalid || summary(otherToken)[storage.Catalog].Invalid {
		t.Fatal("invalid legacy catalog must be reported only to its owner")
	}
	if _, err := f.db.ExecContext(t.Context(), `UPDATE content_items SET body = '{"entries":[]}' WHERE kind = 'catalog' AND id = 'legacy'`); err != nil {
		t.Fatal(err)
	}
	if group := summary(testAPISessionToken)[storage.Catalog]; group.Invalid || group.CardCount != 0 || group.Count != 1 {
		t.Fatalf("a valid empty catalog was classified as invalid: %+v", group)
	}
}

func TestConditionalContentSummaryIncludesTripPreviewDependencies(t *testing.T) {
	t.Parallel()
	testConditionalContentSummaryIncludesTripPreviewDependencies(t, testUniverse(t))
}

func testConditionalContentSummaryIncludesTripPreviewDependencies(t *testing.T, f universeFixture) {
	t.Helper()
	const path = "/api/v1/content-summary"
	const other = "unrelated-account"
	testAccount(t, f, other)
	type response struct {
		Version   string
		Unchanged bool
		Kinds     map[storage.ContentKind]storage.ContentKindSummary
	}
	read := func(token, since string) response {
		t.Helper()
		return readResult[response](t, requestAPI(f.mux, "GET", path+"?since="+url.QueryEscape(since), token, "", ""), 200)
	}
	empty := read(testAPISessionToken, "")
	if empty.Version == "" || empty.Unchanged || empty.Kinds == nil || len(empty.Kinds) != 0 {
		t.Fatalf("wanted a versioned empty snapshot: %+v", empty)
	}
	put := func(kind storage.ContentKind, id, body string, revision int64) int64 {
		t.Helper()
		next, err := f.universe.PutContent(t.Context(), storage.Content{Kind: kind, ID: id, Body: json.RawMessage(body), Revision: revision})
		if err != nil {
			t.Fatal(err)
		}
		return next
	}
	put(storage.Trip, "open", `{"id":"open","from":"2026-01-01","to":"","title":"Legacy import"}`, 0)
	revision := put(storage.Event, "event", `{"tripId":"open","item":{"kind":"event","date":"2026-01-09","name":"Before"}}`, 0)
	first := read(testAPISessionToken, empty.Version)
	trip := first.Kinds[storage.Trip].Items[0]
	wantVersion := empty.Version + "event=" + first.Kinds[storage.Event].Version + ",trip=" + first.Kinds[storage.Trip].Version
	if first.Unchanged || first.Version != wantVersion || trip.LastEventDay != "2026-01-09" {
		t.Fatalf("missing preview for open trip: %+v", first)
	}
	if same := read(testAPISessionToken, first.Version); !same.Unchanged || same.Kinds != nil || same.Version != first.Version {
		t.Fatalf("expected a version-only response: %+v", same)
	}
	if unrelated := read(other, first.Version); unrelated.Unchanged || unrelated.Version != empty.Version || len(unrelated.Kinds) != 0 {
		t.Fatalf("another account inherited local content: %+v", unrelated)
	}
	put(storage.Event, "event", `{"tripId":"open","item":{"kind":"event","date":"2026-01-20","name":"After"}}`, revision)
	updated := read(testAPISessionToken, first.Version)
	preview := updated.Kinds[storage.Trip].Items[0]
	if updated.Unchanged || updated.Version == first.Version || preview.LastEventDay != "2026-01-20" || preview.Version != trip.Version {
		t.Fatalf("event change did not invalidate just the preview and event body: %+v", updated)
	}
	if err := storage.VerifyContentIndex(t.Context(), f.db); err != nil {
		t.Fatal(err)
	}
}

func TestSparseSearchPreservesCursorAcrossBatches(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	_, err := f.db.ExecContext(t.Context(), `
		WITH RECURSIVE candidates(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM candidates WHERE n<104)
		INSERT INTO content_items(user_id,kind,id,sort_order,body,revision)
		SELECT users.id,'document',format('doc-%03d',n),0,
			json_object('values',json_array(CASE WHEN n>102 THEN 'Длинный ПоЕзД' ELSE 'Документ' END)),1
		FROM candidates CROSS JOIN users WHERE users.legacy_owner=1`)
	if err != nil {
		t.Fatal(err)
	}
	search := func(next string) (string, string) {
		t.Helper()
		data := jsonBody(t, map[string]any{"q": "ЕЗД", "kind": "document", "limit": 1, "cursor": next})
		res := readResult[struct {
			Items      []contentRecord
			NextCursor string
		}](t, requestAPI(f.mux, "POST", "/api/v1/search", testAPISessionToken, "", data), 200)
		if len(res.Items) != 1 {
			t.Fatalf("search returned %d rows", len(res.Items))
		}
		return res.Items[0].ID, res.NextCursor
	}
	first, next := search("")
	if first != "doc-103" || next == "" {
		t.Fatalf("first search page: %s (next cursor %q)", first, next)
	}
	if last, next := search(next); last != "doc-104" || next != "" {
		t.Fatalf("second search page: %s (next cursor %q)", last, next)
	}
}
