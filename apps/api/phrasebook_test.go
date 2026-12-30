//go:build !phrasebook_prepare

package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestPhrasebookAccountLifecycle(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const book = "/api/v1/content/phrasebook/phrasebook"
	const pref = "/api/v1/preferences/phrasebook-language"
	const other = "synthetic-phrasebook-second-account"
	testAccount(t, f, other)
	req := func(method, path, key, body string) *httptest.ResponseRecorder {
		return requestAPI(f.mux, method, path, testAPISessionToken, key, body)
	}
	revision := func(r *httptest.ResponseRecorder, status int) int64 {
		return readResult[struct{ Revision int64 }](t, r, status).Revision
	}
	edit := func(path, key, fields string, rev int64) *httptest.ResponseRecorder {
		return req("PATCH", path, key, fmt.Sprintf(`{"revision":%d,%s}`, rev, fields))
	}
	selectLanguage := func(key, language string, rev int64) *httptest.ResponseRecorder {
		return edit(pref, key, `"languageId":"`+language+`"`, rev)
	}
	preference := func(token string) storage.PhrasebookPreference {
		return readResult[storage.PhrasebookPreference](t, requestAPI(f.mux, "GET", pref, token, "", ""), 200)
	}
	checkPref := func(id string, rev int64) {
		p := preference(testAPISessionToken)
		if p.Revision != rev || id == "" && p.LanguageID != nil || id != "" && (p.LanguageID == nil || *p.LanguageID != id) {
			t.Fatalf("wrong preference at revision %d", rev)
		}
	}
	checkPref("", 0)
	expectStatus(t, req("GET", book, "", ""), 404)
	expectStatus(t, selectLanguage("absent", "tr", 0), 400)
	langs := `[{"id":"tr","label":"Турецкий","tag":"TR","direction":"ltr"},{"id":"ko","label":"Корейский","tag":"ko","direction":"ltr"}]`
	fields := `"fields":{"baseLanguageTag":"RU","languages":` + langs + `,"categories":[{"id":"a","title":"Общение"},{"id":"b","title":"Дорога"}]}`
	created := revision(edit(book, "create", fields, 0), 200)
	if revision(edit(book, "create", fields, 0), 200) != created {
		t.Fatal("duplicate create")
	}
	expectStatus(t, requestAPI(f.mux, "GET", book, other, "", ""), 404)
	read := func() contentRecord { return readResult[contentRecord](t, req("GET", book, "", ""), 200) }
	first := read()
	if !strings.Contains(string(first.Body), `"baseLanguageTag":"ru"`) || !strings.Contains(string(first.Body), `"tag":"tr"`) {
		t.Fatal("expected canonical tags")
	}
	chosen := revision(selectLanguage("select", "tr", 0), 200)
	if next := read(); next.Revision != created || next.Version != first.Version {
		t.Fatal("a preference rewrote the book")
	}
	if p := preference(other); p.LanguageID != nil || p.Revision != 0 {
		t.Fatal("preference leaked")
	}
	path := book + "/phrases/hello"
	variants := `[{"id":"t","languageId":"tr","text":"Merhaba","pronunciation":"Мерхаба"},{"id":"k","languageId":"ko","text":"안녕","pronunciation":"Аннён"}]`
	phrase := func(v string) string {
		return `"phrase":{"meaning":"Здравствуйте","categoryId":"a","variants":` + v + `}`
	}
	add := phrase(variants) + `,"create":true`
	expectStatus(t, edit(path, "missing", phrase("[]"), created), 404)
	added := revision(edit(path, "add", add, created), 200)
	if r := revision(edit(path, "add", add, created), 200); r != added {
		t.Fatal("replay rewrote phrase")
	}
	if r := revision(edit(path, "stale", phrase(variants), created), 409); r != added {
		t.Fatal("wrong conflict revision")
	}
	expectStatus(t, edit(path, "unsafe", phrase("[]"), added), 400)
	expectStatus(t, edit(path, "bad-text", phrase(strings.Replace(variants, `"Merhaba"`, `""`, 1)), added), 400)
	expectStatus(t, edit(book, "remove-used", `"fields":{"languages":[]}`, added), 400)
	expectStatus(t, edit(book, "remove-category", `"fields":{"categories":[]}`, added), 400)
	expectStatus(t, edit(book, "change-base", `"fields":{"baseLanguageTag":"fr"}`, added), 400)
	expectStatus(t, edit(path, "bad-order", phrase(variants)+`,"beforeId":"hello","moveToEnd":true`, added), 400)
	cleared := revision(edit(path, "explicit", phrase("[]")+`,"removedVariantIds":["t","k"]`, added), 200)
	if !strings.Contains(string(read().Body), `"id":"hello"`) {
		t.Fatal("last variant deletion removed phrase")
	}
	trimmed := revision(edit(book, "remove-profile", `"fields":{"languages":[]}`, cleared), 200)
	checkPref("", chosen+1)
	if r := revision(selectLanguage("select", "tr", 0), 200); r != chosen {
		t.Fatal("lost original receipt")
	}
	checkPref("", chosen+1)
	if r := revision(selectLanguage("stale-pref", "tr", chosen), 409); r != chosen+1 {
		t.Fatal("stale selection revived")
	}
	rollback := func(rev, target int64, key string) int64 {
		return revision(req("POST", book+"/rollback", key, fmt.Sprintf(`{"revision":%d,"targetRevision":%d}`, rev, target)), 200)
	}
	restored := rollback(trimmed, added, "restore")
	selected := revision(selectLanguage("select-again", "tr", chosen+1), 200)
	restored = rollback(restored, created, "keep-language")
	checkPref("tr", selected)
	absent := rollback(restored, 0, "before-create")
	checkPref("", selected+1)
	expectStatus(t, req("GET", book, "", ""), 404)
	if r := revision(edit(book, "stale-recreate", fields, 0), 409); r != absent {
		t.Fatal("missing tombstone revision")
	}
	revision(edit(book, "recreate", fields, absent), 200)
	h := readResult[struct{ Items []storage.HistoryEntry }](t, req("GET", book+"/history", "", ""), 200)
	if len(h.Items) != 8 {
		t.Fatalf("unexpected history: %d edits", len(h.Items))
	}
	if err := storage.VerifyContentIndex(t.Context(), f.db); err != nil {
		t.Fatal(err)
	}
}

func TestPhrasebookSafeOrderingAndExtensions(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const root = "/api/v1/content/phrasebook/phrasebook"
	original := `{"baseLanguageTag":"ru","futureBook":1,"languages":[{"id":"en","label":"English","tag":"en","direction":"ltr","futureLang":1}],"categories":[{"id":"a","title":"A","futureCategory":1},{"id":"b","title":"B"}],"phrases":[{"id":"one","meaning":"один","categoryId":"a","futurePhrase":1,"variants":[{"id":"v","text":"one","languageId":"en","pronunciation":"уан","futureVariant":1}]}]}`
	if _, err := f.db.Exec("INSERT INTO content_items SELECT id,'phrasebook','phrasebook',0,?,1 FROM users WHERE legacy_owner=1", original); err != nil {
		t.Fatal(err)
	}
	rev := int64(1)
	edit := func(path, fields string) {
		r := requestAPI(f.mux, "PATCH", root+path, testAPISessionToken, fmt.Sprintf("step-%d", rev), fmt.Sprintf(`{"revision":%d,%s}`, rev, fields))
		rev = readResult[struct{ Revision int64 }](t, r, 200).Revision
	}
	edit("", `"fields":{"languages":[{"id":"en","label":"Английский","tag":"en","direction":"ltr"}],"categories":[{"id":"a","title":"New"},{"id":"b","title":"B"}]}`)
	fields := `"phrase":{"categoryId":"a","meaning":"один","variants":[{"id":"v","text":"One","languageId":"en","pronunciation":"уан"}]}`
	edit("/phrases/one", fields)
	snapshot := readResult[contentRecord](t, requestAPI(f.mux, "GET", root, testAPISessionToken, "", ""), 200)
	for _, part := range []string{"Book", "Lang", "Category", "Phrase", "Variant"} {
		if !strings.Contains(string(snapshot.Body), "future"+part) {
			t.Fatal("lost extension", part)
		}
	}
	edit("/phrases/two", fields+`,"create":true,"beforeId":"one"`)
	edit("/phrases/three", fields+`,"create":true`)
	edit("/phrases/two", fields+`,"moveToEnd":true`)
	edit("/phrases/one", strings.Replace(fields, `"categoryId":"a"`, `"categoryId":"b"`, 1))
	edit("/phrases/three", `"remove":true`)
	snapshot = readResult[contentRecord](t, requestAPI(f.mux, "GET", root, testAPISessionToken, "", ""), 200)
	var final struct{ Phrases []struct{ ID string } }
	if json.Unmarshal(snapshot.Body, &final) != nil || len(final.Phrases) != 2 || final.Phrases[0].ID != "two" || final.Phrases[1].ID != "one" {
		t.Fatal("unexpected order")
	}
}

func TestPhrasebookPermissionsAndInvalidRollback(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const addr = "/content/phrasebook/phrasebook"
	const pref = "/preferences/phrasebook-language"
	grant := func(scope, key string) (string, string) {
		g := readResult[struct{ ID, Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, key, fmt.Sprintf(`{"scopes":["%s"],"lifetimeSeconds":600}`, scope)), 201)
		return g.ID, g.Token
	}
	_, document := grant("write:document", "documents")
	id, writer := grant("write:phrasebook", "writer")
	_, reader := grant("read:phrasebook", "reader")
	const body = `{"revision":0,"fields":{"baseLanguageTag":"ru","languages":[{"id":"tr","label":"Турецкий","tag":"tr","direction":"ltr"}]}}`
	path := "/internal/v1" + addr
	expectStatus(t, requestAPI(f.mux, "PATCH", path, document, "create", body), 403)
	expectStatus(t, requestAPI(f.mux, "PATCH", path, reader, "create", body), 403)
	first := readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PATCH", path, writer, "create", body), 200).Revision
	expectStatus(t, requestAPI(f.mux, "GET", path, writer, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "GET", path, reader, "", ""), 200)
	expectStatus(t, requestAPI(f.mux, "GET", path+"/history", reader, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1"+pref, reader, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/agents/"+id, testAPISessionToken, "", ""), 204)
	expectStatus(t, requestAPI(f.mux, "PATCH", path, writer, "create", body), 401)
	for _, bad := range []string{
		`"languages":[{"id":"ae","label":"UAE","tag":"ar_AE","direction":"rtl"}]`,
		`"languages":[{"id":"tr","label":"Turkish","tag":"tr","direction":"sideways"}]`,
		`"categories":[{"id":"a","title":"one"},{"id":"a","title":"two"}]`,
		`"categories":[{"id":"a","title":"\u0000"}]`,
		`"categories":[{"id":"a","title":"` + strings.Repeat("A", 24<<10) + `"}]`,
	} {
		expectStatus(t, requestAPI(f.mux, "PATCH", "/api/v1"+addr, testAPISessionToken, "invalid", fmt.Sprintf(`{"revision":%d,"fields":{%s}}`, first, bad)), 400)
	}
	second := readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PATCH", "/api/v1"+addr, testAPISessionToken, "new", fmt.Sprintf(`{"revision":%d,"fields":{"categories":[]}}`, first)), 200).Revision
	chosen := readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PATCH", "/api/v1"+pref, testAPISessionToken, "choose", `{"revision":0,"languageId":"tr"}`), 200)
	for name, invalid := range map[string]string{
		"missing-category": `{"baseLanguageTag":"en","languages":[],"categories":[],"phrases":[{"id":"orphan","categoryId":"missing","meaning":"test","variants":[]}]}`,
		"wrong-case":       `{"baseLanguageTag":"en","Languages":[],"categories":[],"phrases":[]}`,
		"nested-case":      `{"baseLanguageTag":"en","languages":[{"Id":"tr","label":"Turkish","tag":"tr","direction":"ltr"}],"categories":[],"phrases":[]}`,
		"null-context":     `{"baseLanguageTag":"ru","languages":[],"categories":[{"id":"a","title":"A"}],"phrases":[{"id":"p","meaning":"X","categoryId":"a","context":null,"variants":[]}]}`,
		"empty-register":   `{"baseLanguageTag":"ru","languages":[{"id":"tr","label":"Turkish","tag":"tr","direction":"ltr"}],"categories":[{"id":"a","title":"A"}],"phrases":[{"id":"p","meaning":"X","categoryId":"a","variants":[{"id":"a","languageId":"tr","text":"X","pronunciation":"Y","register":""}]}]}`,
	} {
		if _, err := f.db.Exec("UPDATE api_mutations SET after_value=? WHERE revision=?", `{"sortOrder":0,"body":`+invalid+`}`, first); err != nil {
			t.Fatal(err)
		}
		expectStatus(t, requestAPI(f.mux, "POST", "/api/v1"+addr+"/rollback", testAPISessionToken, name, fmt.Sprintf(`{"revision":%d,"targetRevision":%d}`, second, first)), 400)
	}
	selection := readResult[storage.PhrasebookPreference](t, requestAPI(f.mux, "GET", "/api/v1"+pref, testAPISessionToken, "", ""), 200)
	if selection.LanguageID == nil || *selection.LanguageID != "tr" || selection.Revision != chosen.Revision {
		t.Fatal("invalid rollback changed the selected language")
	}
	if record := readResult[contentRecord](t, requestAPI(f.mux, "GET", path, reader, "", ""), 200); record.Revision != second {
		t.Fatal("invalid rollback changed the book")
	}
}

func TestMCPPhrasebookSizeBudget(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const root = "/api/v1/content/phrasebook/phrasebook"
	const session = testAPISessionToken
	grant := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", session, "size-grant", `{"scopes":["read:phrasebook","write:phrasebook"],"audience":"mcp","lifetimeSeconds":600}`), 201)
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "ledger.sqlite"), storage.MCPSchema)
	client := accountMCPClient(t, f, db)(grant.Token)
	t.Cleanup(func() {
		if err := client.Close(); err != nil {
			t.Error(err)
		}
	})
	call := func(name string, args any) *mcp.CallToolResult {
		t.Helper()
		r, err := client.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || r.IsError {
			t.Fatalf("tool %s failed (%v)", name, err)
		}
		return r
	}
	fields := map[string]any{"baseLanguageTag": "ru", "categories": []any{map[string]string{"id": "a", "title": strings.Repeat("a", 24000)}}}
	call("upsert_phrasebook", map[string]any{"revision": 0, "idempotencyKey": "near-limit-directory", "fields": fields})
	get := func() contentRecord {
		return readResult[contentRecord](t, requestAPI(f.mux, "GET", root, session, "", ""), 200)
	}
	rev := get().Revision
	phrase := func(n int) map[string]any {
		return map[string]any{"categoryId": "a", "meaning": strings.Repeat("a", n), "variants": []any{}}
	}
	for i := 0; i < 6; i++ {
		id := fmt.Sprintf("p%d", i)
		size := 24000
		if i == 5 {
			size = 18000
		}
		body := jsonBody(t, map[string]any{"revision": rev, "create": true, "phrase": phrase(size)})
		rev = readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PATCH", root+"/phrases/"+id, session, id, body), 200).Revision
	}
	call("update_phrasebook_phrase", map[string]any{"revision": rev, "id": "p0", "idempotencyKey": "near-limit-edit", "phrase": phrase(24001)})
	before := get()
	data, err := json.Marshal(call("get_content", map[string]string{"kind": "phrasebook", "id": "phrasebook"}).StructuredContent)
	var record contentRecord
	if err != nil || json.Unmarshal(data, &record) != nil || record.Revision != before.Revision || len(record.Body) < 157*1024 {
		t.Fatal("large book could not be read through MCP")
	}
	for _, body := range []map[string]any{
		{"revision": before.Revision, "phrase": phrase(24576)},
		{"revision": before.Revision, "phrase": phrase(24000), "create": true},
	} {
		id := "p0"
		if body["create"] == true {
			id = "over-book-budget"
		}
		expectStatus(t, requestAPI(f.mux, "PATCH", root+"/phrases/"+id, session, "oversize-"+id, jsonBody(t, body)), 400)
	}
	if after := get(); after.Revision != before.Revision || after.Version != before.Version {
		t.Fatal("oversize edit advanced the book")
	}
}
