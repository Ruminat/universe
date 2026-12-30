package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"universe-api/internal/reader"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type readerToken struct {
	storage.Agent
	Token string
}

func issueReader(t *testing.T, f universeFixture, session string) readerToken {
	t.Helper()
	return readResult[readerToken](t, requestAPI(f.mux, "POST", "/api/v1/agents", session, "reader", `{"audience":"mcp","scopes":["read:universe"],"lifetimeSeconds":600}`), 201)
}

func internalReader(f universeFixture, method, path, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/internal/v1"+path, strings.NewReader(body))
	req.RemoteAddr = "127.0.0.1:8020"
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, req)
	return w
}

func readerDelegation(t *testing.T, f universeFixture, token string) string {
	t.Helper()
	return readResult[struct{ Delegation string }](t, internalReader(f, "GET", "/mcp-grant?scope=read:universe", token, ""), 200).Delegation
}

func TestUniverseReaderOAuth(t *testing.T) {
	secret := randomToken()
	t.Setenv("UNIVERSE_CHATGPT_CLIENT_SECRET", secret)
	f := testUniverse(t)
	discovery := readResult[struct {
		Scopes []string `json:"scopes_supported"`
	}](t, requestWithHeaders(f.mux, "GET", "/api/oauth/resource", "", nil), 200)
	q, verifier := sortAuthRequest()
	q.Set("client_id", chatGPTClient)
	q.Set("redirect_uri", chatGPTCallback)
	for _, offer := range []string{"", readScope, strings.Join(discovery.Scopes, " ")} {
		q.Del("scope")
		if offer != "" {
			q.Set("scope", offer)
		}
		if field(t, requestAPI(f.mux, "GET", "/api/v1/oauth/consent?"+q.Encode(), testAPISessionToken, "", ""), "scope") != readScope {
			t.Fatal("missing reader consent")
		}
	}
	consent := "/api/v1/oauth/consent?" + q.Encode()
	expectStatus(t, requestAPI(f.mux, "POST", consent, testAPISessionToken, "", `{"allow":true}`), 400)
	redirect, err := url.Parse(field(t, requestAPI(f.mux, "POST", consent, testAPISessionToken, "", `{"allow":true,"scope":"read:universe"}`), "redirect"))
	if err != nil {
		t.Fatal(err)
	}
	exchange := func(form url.Values) *httptest.ResponseRecorder {
		form.Set("client_id", chatGPTClient)
		form.Set("client_secret", secret)
		return requestWithHeaders(f.mux, "POST", "/api/oauth/token", form.Encode(), map[string]string{"Content-Type": "application/x-www-form-urlencoded"})
	}
	type tokens struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Scope   string
	}
	first := readResult[tokens](t, exchange(url.Values{"grant_type": {"authorization_code"}, "code": {redirect.Query().Get("code")}, "code_verifier": {verifier}, "resource": {testAPIOrigin + "/mcp"}, "redirect_uri": {chatGPTCallback}}), 200)
	refresh := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {first.Refresh}, "scope": {travelScope}}
	expectStatus(t, exchange(refresh), 400)
	refresh.Del("scope")
	next := readResult[tokens](t, exchange(refresh), 200)
	if first.Scope != readScope || next.Scope != readScope || next.Refresh == first.Refresh {
		t.Fatal("incorrect refresh profile")
	}
	active := readResult[[]storage.BrowserAgentGrant](t, requestAPI(f.mux, "GET", "/api/v1/oauth/connections", testAPISessionToken, "", ""), 200)
	if len(active) != 1 || active[0].Scope != readScope {
		t.Fatalf("missing reader grant: %v", active)
	}
	delegation := readerDelegation(t, f, next.Access)
	expectStatus(t, internalReader(f, "POST", "/reader/list_sections", delegation, "{}"), 200)
	expectStatus(t, requestAPI(f.mux, "DELETE", "/api/v1/oauth/connections", testAPISessionToken, "", ""), 204)
	expectStatus(t, internalReader(f, "POST", "/reader/list_sections", delegation, "{}"), 401)
	refresh.Set("refresh_token", next.Refresh)
	expectStatus(t, exchange(refresh), 400)
}

func TestUniverseReaderMCP(t *testing.T) {
	f := testUniverse(t)
	token := issueReader(t, f, testAPISessionToken)
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "mcp.sqlite"), storage.MCPSchema)
	session := accountMCPClient(t, f, db)(token.Token)
	t.Cleanup(func() {
		if err := session.Close(); err != nil {
			t.Error(err)
		}
	})
	tools, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tool := range tools.Tools {
		names = append(names, tool.Name)
		a := tool.Annotations
		expected := map[string][]string{"list_sections": {"cursor", "limit"}, "list_content": {"sectionId", "parentRef", "collectionId", "cursor", "limit"}, "get_content": {"ref"}, "search_content": {"query", "withinRef", "sectionId", "cursor", "limit"}}
		var shape struct {
			Type       string
			Properties map[string]struct{ Description string }
		}
		if err := json.Unmarshal([]byte(jsonBody(t, tool.InputSchema)), &shape); err != nil {
			t.Fatal(err)
		}
		if shape.Type != "object" || len(shape.Properties) != len(expected[tool.Name]) {
			t.Fatalf("incorrect input schema for %s", tool.Name)
		}
		for _, key := range expected[tool.Name] {
			if shape.Properties[key].Description == "" {
				t.Fatalf("%s.%s has no description", tool.Name, key)
			}
		}
		if tool.InputSchema == nil || tool.OutputSchema == nil || a == nil || !a.ReadOnlyHint || a.DestructiveHint == nil || *a.DestructiveHint || a.OpenWorldHint == nil || *a.OpenWorldHint || !strings.Contains(jsonBody(t, tool.Meta), readScope) {
			t.Fatalf("tool schema: %+v", tool)
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, []string{"get_content", "list_content", "list_sections", "search_content"}) {
		t.Fatalf("unexpected tools %v", names)
	}
	call := func(name string, args any) string {
		t.Helper()
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError {
			t.Fatalf("tool %s: %v %+v", name, err, result)
		}
		return jsonBody(t, result.StructuredContent)
	}
	var sections reader.Sections
	if err := json.Unmarshal([]byte(call("list_sections", map[string]int{"limit": 20})), &sections); err != nil {
		t.Fatal(err)
	}
	if len(sections.Items) != 5 || sections.NextCursor != "" {
		t.Fatal("missing empty sections")
	}
	for _, section := range sections.Items {
		if section.ID == "travel" && slices.Contains(section.Types, "phrasebook") != storage.PhrasebookEnabled {
			t.Fatal("incorrect phrasebook capability")
		}
	}
	if got := call("list_content", map[string]string{"sectionId": "travel"}); !strings.Contains(got, `"items":[]`) {
		t.Fatalf("empty listing %s", got)
	}
	if _, err := f.universe.PutContent(t.Context(), storage.Content{Kind: storage.Trip, ID: "example", Body: json.RawMessage(`{"title":"Spring","from":"2026-03-01","summary":"A quiet month"}`)}); err != nil {
		t.Fatal(err)
	}
	var hits reader.Hits
	if err := json.Unmarshal([]byte(call("search_content", map[string]string{"query": "quiet"})), &hits); err != nil || len(hits.Items) != 1 {
		t.Fatalf("missing search hit %v", err)
	}
	if got := call("get_content", reader.Get{Ref: hits.Items[0].Ref}); !strings.Contains(got, "A quiet month") {
		t.Fatal("missing trip fields")
	}
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "upsert_document", Arguments: map[string]any{}})
	if err == nil && !result.IsError {
		t.Fatal("read grant advertised a write")
	}
}

func TestUniverseReaderAuthority(t *testing.T) {
	f := testUniverse(t)
	otherSession := "second-reader"
	otherID := testAccount(t, f, otherSession)
	owner := issueReader(t, f, testAPISessionToken)
	other := issueReader(t, f, otherSession)
	a, b := readerDelegation(t, f, owner.Token), readerDelegation(t, f, other.Token)
	for _, grant := range []string{`{"audience":"api","scopes":["read:universe"],"lifetimeSeconds":600}`, `{"audience":"mcp","scopes":["read:universe","write:trip"],"lifetimeSeconds":600}`} {
		expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "mixed", grant), 400)
	}
	// Same source ID in both accounts; missing fields and relations must never fall back to another owner.
	for _, s := range []struct{ id, value string }{{owner.UserID, "Mine"}, {otherID, "Other"}} {
		_, err := f.db.ExecContext(t.Context(), `INSERT INTO content_items(user_id,kind,id,sort_order,revision,body) VALUES(?,'billing','billing',0,1,?)`, s.id, `{"summary":"`+s.value+`","fields":[{"label":"Account","value":"`+s.value+`"}],"password":"hidden-marker"}`)
		if err != nil {
			t.Fatal(err)
		}
	}
	snapshot := func() string {
		var state string
		if err := f.db.QueryRowContext(t.Context(), `SELECT json_group_array(json_array(user_id,kind,id,sort_order,revision,body)) FROM (SELECT * FROM content_items ORDER BY user_id,kind,id)`).Scan(&state); err != nil {
			t.Fatal(err)
		}
		return state
	}
	before := snapshot()
	post := func(token, name string, input any) *httptest.ResponseRecorder {
		return internalReader(f, "POST", "/reader/"+name, token, jsonBody(t, input))
	}
	sections := readResult[reader.Sections](t, post(a, "list_sections", reader.Page{Limit: 1}), 200)
	if len(sections.Items) != 1 || sections.NextCursor == "" {
		t.Fatal("missing sections cursor")
	}
	expectStatus(t, post(b, "list_sections", reader.Page{Cursor: sections.NextCursor}), 400)
	expectStatus(t, post(a, "list_content", reader.List{SectionID: "general", Page: reader.Page{Cursor: sections.NextCursor}}), 400)
	ownerPage := readResult[reader.Cards](t, post(a, "list_content", reader.List{SectionID: "general"}), 200)
	if len(ownerPage.Items) != 1 {
		t.Fatalf("listing %v", ownerPage)
	}
	ref := ownerPage.Items[0].Ref
	expectStatus(t, post(b, "get_content", reader.Get{Ref: ref}), 400)
	expectStatus(t, post(b, "search_content", reader.Search{Query: "Mine", WithinRef: ref}), 400)
	expectStatus(t, post(b, "list_content", reader.List{ParentRef: ref, CollectionID: "fields"}), 400)
	entity := readResult[reader.Entity](t, post(a, "get_content", reader.Get{Ref: ref}), 200)
	if entity.Title != "Платёжные реквизиты" || entity.Fields["summary"] != "Mine" || len(entity.Collections) != 1 || strings.Contains(jsonBody(t, entity), "hidden-marker") {
		t.Fatal("incorrect account projection")
	}
	fields := readResult[reader.Cards](t, post(a, "list_content", reader.List{ParentRef: ref, CollectionID: "fields"}), 200)
	if len(fields.Items) != 1 {
		t.Fatal("missing billing field")
	}
	detail := readResult[reader.Entity](t, post(a, "get_content", reader.Get{Ref: fields.Items[0].Ref}), 200)
	if detail.Parent == nil || detail.Parent.Ref != ref || detail.Fields["value"] != "Mine" {
		t.Fatal("nested projection escaped parent")
	}
	for _, term := range []string{"Other", "hidden-marker"} {
		if hits := readResult[reader.Hits](t, post(a, "search_content", reader.Search{Query: term}), 200); len(hits.Items) != 0 {
			t.Fatal("out-of-scope hit")
		}
	}
	expectStatus(t, post(a, "list_content", reader.List{SectionID: "vault"}), 400)
	expectStatus(t, internalReader(f, "GET", "/mcp-grant?scope=write:billing", owner.Token, ""), 403)
	expectStatus(t, internalReader(f, "PATCH", "/content/billing/billing", a, `{"revision":1,"fields":{"summary":"Changed"}}`), 403)
	expectStatus(t, internalReader(f, "POST", "/content/billing/billing/rollback", a, `{"revision":1,"targetRevision":0}`), 403)
	expectStatus(t, internalReader(f, "GET", "/content/billing/billing", a, ""), 403)
	direct := readResult[readerToken](t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken, "limited", `{"audience":"api","scopes":["read:trip"],"lifetimeSeconds":600}`), 201)
	expectStatus(t, post(direct.Token, "list_sections", reader.Page{}), 403)
	if before != snapshot() {
		t.Fatal("reader changed stored user content")
	}
}

func TestUniverseReaderScanContinuation(t *testing.T) {
	f := testUniverse(t)
	token := issueReader(t, f, testAPISessionToken)
	grant := readerDelegation(t, f, token.Token)
	for i := range 19 {
		value := "filler"
		if i == 18 {
			value = "needle"
		}
		if _, err := f.universe.PutContent(t.Context(), storage.Content{Kind: storage.Document, ID: fmt.Sprint(i), SortOrder: i, Body: json.RawMessage(`{"metadata":{"title":"` + value + `"},"manifest":{"path":"test.pdf"}}`)}); err != nil {
			t.Fatal(err)
		}
	}
	search := func(args reader.Search) *httptest.ResponseRecorder {
		return internalReader(f, "POST", "/reader/search_content", grant, jsonBody(t, args))
	}
	args := reader.Search{Query: "NEEDLE", SectionID: "general"}
	first := readResult[reader.Hits](t, search(args), 200)
	if len(first.Items) != 0 || first.NextCursor == "" {
		t.Fatal("missing empty-window continuation")
	}
	args.Cursor = first.NextCursor
	bad := args
	bad.SectionID = ""
	expectStatus(t, search(bad), 400)
	bad = args
	bad.Query = "filler"
	expectStatus(t, search(bad), 400)
	second := readResult[reader.Hits](t, search(args), 200)
	if len(second.Items) != 1 || second.Items[0].Snippet != "needle" || second.NextCursor != "" {
		t.Fatalf("incorrect next window %+v", second)
	}
}

func TestUniverseReaderNestedModels(t *testing.T) {
	f := testUniverse(t)
	s := readSession{ctx: t.Context(), api: &universeAPI{db: f.universe, sessions: f.sessions}, owner: f.sessions.ownerID}
	seed := func(kind storage.ContentKind, id, body string) {
		t.Helper()
		_, err := f.universe.PutContent(t.Context(), storage.Content{Kind: kind, ID: id, Body: json.RawMessage(body)})
		if err != nil {
			t.Fatal(err)
		}
	}
	get := func(ref string) reader.Entity {
		t.Helper()
		entity, err := s.get(reader.Get{Ref: ref})
		if err != nil {
			t.Fatal(err)
		}
		return entity
	}
	children := func(ref, collection string) []reader.Card {
		t.Helper()
		page, err := s.list(reader.List{ParentRef: ref, CollectionID: collection})
		if err != nil {
			t.Fatal(err)
		}
		return page.Items
	}
	search := func(args reader.Search) []reader.Hit {
		t.Helper()
		var found []reader.Hit
		for range 30 {
			page, err := s.search(args)
			if err != nil {
				t.Fatal(err)
			}
			found = append(found, page.Items...)
			if page.NextCursor == "" {
				return found
			}
			args.Cursor = page.NextCursor
		}
		t.Fatal("search failed to finish")
		return nil
	}
	otherID := testAccount(t, f, "unrelated-reader")
	for _, link := range []string{"ticket", "other-only"} {
		body := jsonBody(t, map[string]any{"manifest": map[string]any{"path": link + ".pdf"}, "link": "https://example.test/" + link})
		if _, err := f.db.ExecContext(t.Context(), `INSERT INTO content_items(user_id,kind,id,sort_order,revision,body) VALUES(?,'document',?,0,1,?)`, otherID, "foreign-"+link, body); err != nil {
			t.Fatal(err)
		}
	}
	seed(storage.Document, "ticket", `{"manifest":{"path":"ticket.pdf"},"metadata":{"title":"Boarding card"},"link":{"url":"https://example.test/ticket"},"signatures":[{"legacyKey":"ticket.sig","link":"https://example.test/signature"}]}`)
	seed(storage.Trip, "june", `{"title":"June trip"}`)
	seed(storage.Trip, "may", `{"title":"May trip"}`)
	seed(storage.Event, "flight", `{"tripId":"june","item":{"kind":"flight","number":"UV101","note":"hotel pickup","documents":[{"label":"Ticket","url":"https://example.test/ticket"},{"label":"Other","url":"https://example.test/other-only"}]}}`)
	seed(storage.Event, "stay", `{"tripId":"may","item":{"kind":"hotel","name":"Central hotel"}}`)
	seed(storage.Medicine, "medicine", `{"topics":[{"id":"general","title":"General health"}],"timeline":[{"topic":"general","title":"Checkup","text":"Sample laboratory report","document":"Exam"}],"newDriveDocuments":[{"name":"Exam","url":"https://reader:hidden-marker@example.test/private"}],"labs":[{"id":"xyz","name":"Lab value","values":{"2026-12":{"v":5,"lo":1}}}]}`)
	seed(storage.Catalog, "group", `{"title":"Hardware","entries":[{"id":"frame","title":"Frame","specs":[{"label":"Colour","value":"Green"}],"source":{"label":"Source","url":"https://example.test/?X-Amz-Signature=hidden-marker"}}]}`)
	seed(storage.Politics, "politics", `{"sections":[{"id":"issue","title":"Housing","items":[{"topic":"Built space","position":"Land use"}]}]}`)
	seed(storage.Naming, "naming", `{"rules":[{"title":"Year","text":"Use ISO","ex":["2026-12"]}],"examples":[{"bad":"Invoice1","good":"2026-invoice"}]}`)
	if storage.PhrasebookEnabled {
		seed(storage.Phrasebook, "phrasebook", `{"baseLanguageTag":"ru","languages":[{"id":"en","label":"English","tag":"en","direction":"ltr"}],"categories":[{"id":"tr","title":"Transit"}],"phrases":[{"id":"p","meaning":"Привет","categoryId":"tr","variants":[{"id":"a","text":"Hello","languageId":"en","pronunciation":"hello"}]}]}`)
		hits := search(reader.Search{Query: "Hello", SectionID: "travel"})
		if len(hits) != 1 || get(hits[0].Ref).Relations[0].Label != "English" {
			t.Fatal("missing variant or language relation")
		}
	}
	rootRef := func(kind storage.ContentKind, id string) string { return s.ref(readRef{Kind: kind, ID: id}) }
	june := rootRef(storage.Trip, "june")
	hits := search(reader.Search{Query: "HOTEL", WithinRef: june})
	if len(hits) != 1 || hits[0].Type != "event" || !slices.Contains(hits[0].Path, "June trip") {
		t.Fatalf("trip filter leaked another itinerary: %v", hits)
	}
	if _, err := s.search(reader.Search{Query: "hotel", SectionID: "catalog", WithinRef: june}); err == nil {
		t.Fatal("accepted mismatching search filters")
	}
	flights := children(june, "items")
	if len(flights) != 1 {
		t.Fatal("missing itinerary")
	}
	flight := get(flights[0].Ref)
	if flight.Parent == nil || flight.Parent.Ref != june {
		t.Fatal("missing parent trip")
	}
	attachments := children(flight.Ref, "item.documents")
	if len(attachments) != 2 || get(attachments[1].Ref).Relations[0].Ref != "" {
		t.Fatal("external link resolved into another account")
	}
	doc := get(attachments[0].Ref)
	if len(doc.Relations) != 1 || doc.Relations[0].Type != "attachment" || doc.Relations[0].Label != "Ticket" || doc.Relations[0].Ref != rootRef(storage.Document, "ticket") {
		t.Fatalf("unresolved ticket relation: %v", doc.Relations)
	}
	signature := get(children(doc.Relations[0].Ref, "signatures")[0].Ref)
	if len(signature.Relations) != 1 || signature.Relations[0].Type != "signature" || signature.Relations[0].URL != "https://example.test/signature" {
		t.Fatal("missing signature link")
	}
	hits = search(reader.Search{Query: "laboratory", SectionID: "medicine"})
	medical := get(hits[0].Ref)
	legacyID := readString(medical.Fields, "id")
	if !medicalID.MatchString(legacyID) || len(medical.Relations) != 2 || medical.Relations[1].Type != "attachment" || medical.Relations[1].URL != "" || medical.Relations[1].Ref == "" {
		t.Fatalf("invalid legacy medical projection: %v", medical)
	}
	if attachment := get(medical.Relations[1].Ref); attachment.Fields["url"] != nil || len(attachment.Relations) > 0 {
		t.Fatal("credential link escaped projection")
	}
	if got := search(reader.Search{Query: "hidden-marker"}); len(got) != 0 {
		t.Fatal("credential escaped via search")
	}
	if labs := children(rootRef(storage.Medicine, "medicine"), "labs"); get(children(labs[0].Ref, "values")[0].Ref).Fields["date"] != "2026-12" {
		t.Fatal("lab values missing")
	}
	for _, check := range []struct{ section, query, kind string }{{"catalog", "Green", "specs"}, {"random", "Land use", "items"}, {"random", "2026-invoice", "examples"}} {
		hits := search(reader.Search{SectionID: check.section, Query: check.query})
		if len(hits) != 1 || hits[0].Type != check.kind || get(hits[0].Ref).Parent == nil {
			t.Fatalf("missing %s", check.query)
		}
	}
}

func TestUniverseReaderNestedPaginationAndText(t *testing.T) {
	f := testUniverse(t)
	s := readSession{ctx: t.Context(), api: &universeAPI{db: f.universe, sessions: f.sessions}, owner: f.sessions.ownerID}
	items := make([]map[string]string, 140)
	for i := range items {
		items[i] = map[string]string{"title": fmt.Sprintf("R%d", i), "text": "before"}
	}
	long := strings.Repeat("пример😀", 1000) + "the-last-marker"
	items[139]["text"] = long
	save := func(revision int64) int64 {
		t.Helper()
		rev, err := f.universe.PutContent(t.Context(), storage.Content{Kind: storage.Naming, ID: "naming", Revision: revision, Body: json.RawMessage(jsonBody(t, map[string]any{"rules": items}))})
		if err != nil {
			t.Fatal(err)
		}
		return rev
	}
	revision := save(0)
	ref := s.ref(readRef{Kind: storage.Naming, ID: "naming"})
	args := reader.List{ParentRef: ref, CollectionID: "rules", Page: reader.Page{Limit: 20}}
	first, err := s.list(args)
	if err != nil || len(first.Items) != 10 || first.NextCursor == "" {
		t.Fatal("oversized page failed", err)
	}
	find := reader.Search{WithinRef: ref, Query: "the-last-marker"}
	hits, err := s.search(find)
	if err != nil || len(hits.Items) != 0 || hits.NextCursor == "" {
		t.Fatal("nested window missing", err)
	}
	find.Cursor = hits.NextCursor
	hits, err = s.search(find)
	if err != nil || len(hits.Items) != 1 || hits.Items[0].Type != "rules" {
		t.Fatal("long field not searchable", err)
	}
	rule, err := s.get(reader.Get{Ref: hits.Items[0].Ref})
	if err != nil || rule.Fields["text"] != nil || rule.Collections[0].ID != "text.text" {
		t.Fatal("missing text continuation", err)
	}
	pieces := reader.List{ParentRef: rule.Ref, CollectionID: "text.text", Page: reader.Page{Limit: 2}}
	var result strings.Builder
	for {
		page, err := s.list(pieces)
		if err != nil {
			t.Fatal(err)
		}
		for _, piece := range page.Items {
			part, err := s.get(reader.Get{Ref: piece.Ref})
			if err != nil {
				t.Fatal(err)
			}
			text, ok := part.Fields["value"].(string)
			if !ok {
				t.Fatal("missing text part")
			}
			result.WriteString(text)
		}
		if page.NextCursor == "" {
			break
		}
		pieces.Cursor = page.NextCursor
	}
	if result.String() != long {
		t.Fatal("long Unicode field did not round-trip")
	}
	// Editing an anonymous rule's text and reordering preserves its title-based ref.
	items[0]["text"] = "after"
	items[0], items[1] = items[1], items[0]
	save(revision)
	args.Cursor = first.NextCursor
	if _, err := s.list(args); !errors.Is(err, storage.ErrConflict) {
		t.Fatal("stale list cursor accepted", err)
	}
	if _, err := s.search(find); !errors.Is(err, storage.ErrConflict) {
		t.Fatal("stale search cursor accepted", err)
	}
	old, err := s.get(reader.Get{Ref: first.Items[0].Ref})
	if err != nil || old.Fields["text"] != "after" {
		t.Fatal("legacy ref changed after sibling reorder", err)
	}
}
