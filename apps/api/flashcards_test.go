package main

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"universe-api/internal/mcpserver"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func flashcardClients(t *testing.T, f universeFixture) (*sql.DB, func(session, key string, scopes ...string) *mcp.ClientSession) {
	t.Helper()
	db := openTemplateSQLite(t, filepath.Join(t.TempDir(), "mcp.sqlite"), storage.MCPSchema)
	connect := accountMCPClient(t, f, db)
	return db, func(session, key string, scopes ...string) *mcp.ClientSession {
		t.Helper()
		body, err := json.Marshal(map[string]any{"audience": "mcp", "scopes": scopes, "lifetimeSeconds": 600})
		if err != nil {
			t.Fatal(err)
		}
		token := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", session, key, string(body)), http.StatusCreated).Token
		client := connect(token)
		t.Cleanup(func() {
			if err := client.Close(); err != nil {
				t.Error(err)
			}
		})
		return client
	}
}

func TestFlashcardCreationThroughMCP(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherSession = "synthetic-flashcard-session"
	otherID := testAccount(t, f, otherSession)
	const card = `{"deck":"Synthetic deck","front":"Synthetic prompt","back":"Synthetic answer"}`
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/flashcards", "", "", ""), http.StatusUnauthorized)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards", otherSession, "create", card), http.StatusMethodNotAllowed)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/agents", otherSession, "direct",
		`{"scopes":["write:flashcard"],"lifetimeSeconds":600}`), http.StatusBadRequest)

	db, issue := flashcardClients(t, f)
	owner := issue(testAPISessionToken, "flashcard-grant", "read:document")
	writer := issue(otherSession, "flashcard-grant", storage.FlashcardWriteScope)

	create := func(client *mcp.ClientSession, arguments any, wantError bool) int64 {
		t.Helper()
		result, err := client.CallTool(t.Context(), &mcp.CallToolParams{
			Name: "create_flashcard", Arguments: arguments,
		})
		if err != nil || result.IsError != wantError {
			t.Fatalf("unexpected MCP creation result: %v %v", result, err)
		}
		if wantError {
			return 0
		}
		var created mcpserver.CreateFlashcardResult
		data, err := json.Marshal(result.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(data, &created); err != nil || created.ID <= 0 {
			t.Fatalf("expected a card ID, got %s", data)
		}
		return created.ID
	}
	call := func(client *mcp.ClientSession, key, front string, wantError bool) int64 {
		t.Helper()
		return create(client, map[string]string{
			"deck": "Synthetic deck", "front": front, "back": "Synthetic answer", "idempotencyKey": key,
		}, wantError)
	}

	call(owner, "create", "Synthetic prompt", true)
	call(writer, "invalid", "  ", true)
	first := call(writer, "create", "Synthetic prompt", false)
	if _, err := db.ExecContext(t.Context(), "UPDATE operations SET status='pending', result_revision=NULL WHERE user_id=? AND idempotency_key='create'", otherID); err != nil {
		t.Fatal(err)
	}
	if replay := call(writer, "create", "Synthetic prompt", false); replay != first {
		t.Fatalf("expected replay to return %d, got %d", first, replay)
	}
	call(writer, "create", "Different prompt", true)
	second := call(writer, "second", "Second prompt", false)

	type page struct {
		Items     []storage.Flashcard
		NextAfter int64
	}
	cards := func(session, query string) page {
		t.Helper()
		return readResult[page](t, requestAPI(f.mux, "GET", "/api/v1/flashcards"+query, session, "", ""), http.StatusOK)
	}
	if got := cards(testAPISessionToken, ""); got.Items == nil || len(got.Items) != 0 {
		t.Fatalf("unexpected cards in the other account: %+v", got)
	}
	got := cards(otherSession, "?limit=1")
	if len(got.Items) != 1 || !reflect.DeepEqual(got.Items[0], storage.Flashcard{
		ID:            first,
		FlashcardText: storage.FlashcardText{Deck: "Synthetic deck", Front: "Synthetic prompt", Back: "Synthetic answer"},
	}) || got.NextAfter != first {
		t.Fatalf("unexpected first page: %+v", got)
	}
	got = cards(otherSession, "?after="+strconv.FormatInt(first, 10))
	if len(got.Items) != 1 || got.Items[0].ID != second || got.NextAfter != 0 {
		t.Fatalf("unexpected second page: %+v", got)
	}

	var pngData bytes.Buffer
	if err := png.Encode(&pngData, image.NewGray(image.Rect(0, 0, 16, 8))); err != nil {
		t.Fatal(err)
	}
	encoded := base64.StdEncoding.EncodeToString(pngData.Bytes())
	description := storage.FlashcardImageDescription{Alt: "Alt text", Caption: "Caption", Side: "back"}
	fields := storage.FlashcardFields{
		Accent: "teal", Pronunciation: "Pronunciation", Hint: "Hint", Note: "Note",
		Examples: []storage.FlashcardExample{
			{Text: "First example.", Highlight: "First", Translation: "Translation"},
			{Text: "Second example."},
		},
	}
	rich := mcpserver.CreateFlashcardInput{
		IdempotencyKey: "rich",
		FlashcardDraft: storage.FlashcardDraft{
			FlashcardText:   storage.FlashcardText{Deck: "Synthetic deck", Front: "Prompt", Back: "Answer"},
			FlashcardFields: fields,
			Image:           &storage.FlashcardUpload{FlashcardImageDescription: description, Base64: encoded},
		},
	}
	create(owner, rich, true)
	id := create(writer, rich, false)
	if replay := create(writer, rich, false); replay != id {
		t.Fatal("rich card replay changed ID")
	}
	rich.Note = "Changed note"
	create(writer, rich, true)
	rich.Note = fields.Note
	rich.Image.Base64 = "https://example.invalid/image"
	create(writer, rich, true)
	rich.IdempotencyKey = "url"
	create(writer, rich, true)
	response := requestAPI(f.mux, "GET", "/api/v1/flashcards?after="+strconv.FormatInt(second, 10), otherSession, "", "")
	if bytes.Contains(response.Body.Bytes(), []byte(encoded)) {
		t.Fatal("list included image bytes")
	}
	got = readResult[page](t, response, http.StatusOK)
	want := storage.Flashcard{ID: id, FlashcardText: rich.FlashcardText, FlashcardDetails: storage.FlashcardDetails{
		FlashcardFields: fields, Image: &storage.FlashcardImage{FlashcardImageDescription: description, Width: 16, Height: 8},
	}}
	if !reflect.DeepEqual(got.Items, []storage.Flashcard{want}) {
		t.Fatalf("rich card did not round-trip: %+v", got.Items)
	}
	imagePath := func(id int64) string { return "/api/v1/flashcards/" + strconv.FormatInt(id, 10) + "/image" }
	expectStatus(t, requestAPI(f.mux, "GET", imagePath(id), "", "", ""), http.StatusUnauthorized)
	expectStatus(t, requestAPI(f.mux, "GET", imagePath(id), testAPISessionToken, "", ""), http.StatusNotFound)
	expectStatus(t, requestAPI(f.mux, "GET", imagePath(first), otherSession, "", ""), http.StatusNotFound)
	response = requestAPI(f.mux, "GET", imagePath(id), otherSession, "", "")
	picture := readResult[struct{ Type, Base64 string }](t, response, http.StatusOK)
	if picture.Type != "image/png" || picture.Base64 != encoded || response.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("invalid private image response")
	}
}

func TestFlashcardConcurrentAuthors(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	_, issue := flashcardClients(t, f)
	authors := []*mcp.ClientSession{
		issue(testAPISessionToken, "author-a", storage.FlashcardWriteScope),
		issue(testAPISessionToken, "author-b", storage.FlashcardWriteScope, storage.FlashcardReadScope),
	}
	const deck = "Shared deck"
	write := func(key, front string) *mcp.CallToolParams {
		return &mcp.CallToolParams{Name: "create_flashcard", Arguments: map[string]any{
			"idempotencyKey": key, "deck": deck, "front": front, "back": "Answer", "uniqueFront": true,
		}}
	}
	type outcome struct {
		client *mcp.ClientSession
		result *mcp.CallToolResult
		err    error
	}
	start := make(chan struct{})
	finished := make(chan outcome, len(authors))
	for _, author := range authors {
		go func() {
			<-start
			result, err := author.CallTool(t.Context(), write("shared-key", "Prompt"))
			finished <- outcome{author, result, err}
		}()
	}
	close(start)
	var winner outcome
	for range authors {
		got := <-finished
		if got.err != nil {
			t.Fatal(got.err)
		}
		if got.result.IsError {
			message, ok := got.result.Content[0].(*mcp.TextContent)
			if !ok || !strings.Contains(message.Text, "conflict") {
				t.Fatalf("expected a uniqueness conflict, got %+v", got.result)
			}
		} else if winner.client != nil {
			t.Fatal("multiple agents created the same prompt")
		} else {
			winner = got
		}
	}
	if winner.client == nil {
		t.Fatal("all concurrent authors failed")
	}
	replay, err := winner.client.CallTool(t.Context(), write("shared-key", "Prompt"))
	if err != nil || replay.IsError || !reflect.DeepEqual(replay.StructuredContent, winner.result.StructuredContent) {
		t.Fatalf("lost acknowledgement retry returned a different result: %+v %v", replay, err)
	}
	for i, author := range authors {
		result, err := author.CallTool(t.Context(), write("distinct-key", "Prompt "+strconv.Itoa(i)))
		if err != nil || result.IsError {
			t.Fatalf("distinct prompt was rejected: %+v %v", result, err)
		}
	}
	query := storage.FlashcardQuery{Deck: deck, Limit: 2}
	list := func(client *mcp.ClientSession, denied bool) storage.FlashcardPage {
		t.Helper()
		res, err := client.CallTool(t.Context(), &mcp.CallToolParams{Name: "list_flashcards", Arguments: query})
		if err != nil || res.IsError != denied {
			t.Fatalf("unexpected MCP list result: %+v %v", res, err)
		}
		if denied {
			return storage.FlashcardPage{}
		}
		data, err := json.Marshal(res.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		var page storage.FlashcardPage
		if err := json.Unmarshal(data, &page); err != nil {
			t.Fatal(err)
		}
		return page
	}
	list(authors[0], true)
	page := list(authors[1], false)
	if len(page.Items) != 2 || page.Items[0].Front != "Prompt" || page.Items[1].Front != "Prompt 0" || page.NextAfter != page.Items[1].ID {
		t.Fatalf("missing first page of shared deck: %+v", page)
	}
	query.After = page.NextAfter
	page = list(authors[1], false)
	if len(page.Items) != 1 || page.Items[0].Front != "Prompt 1" || page.NextAfter != 0 {
		t.Fatalf("missing final page of shared deck: %+v", page)
	}
	query = storage.FlashcardQuery{Deck: deck, Front: "Prompt"}
	if page = list(authors[1], false); len(page.Items) != 1 || page.Items[0].Back != "Answer" {
		t.Fatalf("incorrect prompt check: %+v", page)
	}
	query.Deck = "Other deck"
	if page = list(authors[1], false); len(page.Items) != 0 {
		t.Fatalf("unexpected match in other deck: %+v", page)
	}
	const otherSession = "synthetic-other-flashcard-reader"
	testAccount(t, f, otherSession)
	query.Deck = deck
	other := issue(otherSession, "read-only", storage.FlashcardReadScope)
	if page = list(other, false); len(page.Items) != 0 {
		t.Fatalf("other account could read the shared deck: %+v", page)
	}
}

func TestDeleteFlashcard(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "synthetic-delete-card"
	user := testAccount(t, f, session)
	create := func() int64 {
		t.Helper()
		id, err := f.universe.CreateFlashcard(t.Context(), storage.Request{UserID: user, Actor: "user"},
			storage.FlashcardDraft{FlashcardText: storage.FlashcardText{Deck: "One", Front: "Prompt", Back: "Answer"}})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	id := create()
	cardID := strconv.FormatInt(id, 10)
	path := "/api/v1/flashcards/" + cardID
	studyPath := "/api/v1/flashcards/study?current=" + cardID
	expectStatus(t, requestAPI(f.mux, "DELETE", path, "", "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, testAPISessionToken, "", ""), 204)
	expectStatus(t, requestAPI(f.mux, "POST", path+"/review", session, "review", `{"revision":0,"rating":"remember"}`), 200)
	for _, check := range []struct {
		token   string
		present bool
	}{{session, true}, {testAPISessionToken, false}} {
		study := readResult[storage.FlashcardStudy](t, requestAPI(f.mux, "GET", studyPath, check.token, "", ""), 200)
		if study.CurrentPresent == nil || *study.CurrentPresent != check.present || len(study.Items) != 0 {
			t.Fatalf("unexpected presence of a card outside the due queue: %+v", study)
		}
	}
	headers := map[string]string{
		"Cookie": sessionCookie + "=" + session, sessionContextHeader: f.sessions.sessionContext(session),
		"Origin": testAPIOrigin,
	}
	for range 2 {
		expectStatus(t, requestWithHeaders(f.mux, "DELETE", path, "", headers), 204)
	}
	page := readResult[storage.FlashcardPage](t, requestAPI(f.mux, "GET", "/api/v1/flashcards", session, "", ""), 200)
	study := readResult[storage.FlashcardStudy](t, requestAPI(f.mux, "GET", studyPath, session, "", ""), 200)
	if len(page.Items) != 0 || study.Total != 0 || len(study.Decks) != 0 || study.CurrentPresent == nil || *study.CurrentPresent {
		t.Fatalf("deleted card remains in catalog or study: %+v, %+v", page, study)
	}
	var related int
	if err := f.db.QueryRowContext(t.Context(), `SELECT
		(SELECT count(*) FROM flashcard_progress WHERE card_id = ?) +
		(SELECT count(*) FROM flashcard_undo WHERE card_id = ?)`, id, id).Scan(&related); err != nil || related != 0 {
		t.Fatalf("deleted card's review data remains: %d, %v", related, err)
	}
	if next := create(); next <= id {
		t.Fatalf("new card reused deleted ID %d: %d", id, next)
	}
	expectStatus(t, requestAPI(f.mux, "POST", path+"/review", session, "stale", `{"revision":0,"rating":"again"}`), 404)
}

func TestFlashcardReviews(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const (
		session = "synthetic-review"
		path    = "/api/v1/flashcards/study"
		body    = `{"revision":0,"rating":"remember"}`
	)
	user := testAccount(t, f, session)
	create := func(deck string) string {
		t.Helper()
		id, err := f.universe.CreateFlashcard(t.Context(), storage.Request{UserID: user, Actor: "user"},
			storage.FlashcardDraft{FlashcardText: storage.FlashcardText{Deck: deck, Front: "Prompt", Back: "Answer"}})
		if err != nil {
			t.Fatal(err)
		}
		return "/api/v1/flashcards/" + strconv.FormatInt(id, 10) + "/review"
	}
	review := create("One")
	other := create("Two")
	get := func(token, query string) storage.FlashcardStudy {
		t.Helper()
		w := requestAPI(f.mux, "GET", path+query, token, "", "")
		if w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("unprotected study response")
		}
		return readResult[storage.FlashcardStudy](t, w, 200)
	}

	expectStatus(t, requestAPI(f.mux, "GET", path, "", "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", path+"?limit=31", session, "", ""), 400)
	expectStatus(t, requestAPI(f.mux, "GET", path+"?deck="+strings.Repeat("a", 161), session, "", ""), 400)
	if study := get(testAPISessionToken, ""); study.Decks == nil || study.Items == nil || study.Total != 0 || len(study.Decks)+len(study.Items) != 0 {
		t.Fatalf("other account could see study data: %+v", study)
	}
	if study := get(session, "?limit=0"); study.Items == nil || len(study.Items) != 0 || study.NewCount != 2 || len(study.Decks) != 2 {
		t.Fatalf("invalid summary: %+v", study)
	}
	if study := get(session, "?deck=One"); len(study.Items) != 1 || study.Items[0].Deck != "One" || study.Items[0].RememberSeconds != 86400 {
		t.Fatalf("invalid filtered study: %+v", study)
	}
	expectStatus(t, requestAPI(f.mux, "POST", review, "", "review", body), 401)
	expectStatus(t, requestAPI(f.mux, "POST", review, testAPISessionToken, "review", body), 404)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "", body), 400)
	for _, invalid := range []string{
		`{"rating":"again"}`, `{"rating":"again","revision":-1}`, `{"revision":0,"rating":"good"}`,
		`{"rating":"again","revision":0,"dueAt":0}`,
	} {
		expectStatus(t, requestAPI(f.mux, "POST", review, session, "review", invalid), 400)
	}
	headers := map[string]string{
		"Cookie": sessionCookie + "=" + session, sessionContextHeader: f.sessions.sessionContext(session),
		"Idempotency-Key": "review", "Content-Type": "application/json",
	}
	expectStatus(t, requestWithHeaders(f.mux, "POST", review, body, headers), 403)
	headers["Origin"] = testAPIOrigin
	for range 2 {
		w := requestWithHeaders(f.mux, "POST", review, body, headers)
		if revision := readResult[map[string]int64](t, w, 200)["revision"]; revision != 1 {
			t.Fatalf("lost acknowledgement replay changed revision to %d", revision)
		}
	}
	for _, query := range []string{"?mode=invalid", "?mode=practice&limit=all", "?mode=practice&limit=0", "?mode=practice&only=1", "?mode=practice&current=1"} {
		expectStatus(t, requestAPI(f.mux, "GET", path+query, session, "", ""), 400)
	}
	if practice := get(session, "?mode=practice&limit=10"); len(practice.Items) != 1 || practice.Items[0].Deck != "One" || practice.Items[0].New || practice.Due != 1 || practice.NewCount != 1 {
		t.Fatalf("practice should include only the reviewed card and preserve the schedule: %+v", practice)
	}
	if len(get(testAPISessionToken, "?mode=practice").Items) != 0 || len(get(session, "?mode=practice&deck=Two").Items) != 0 {
		t.Fatal("practice crossed account or deck boundaries")
	}
	expectStatus(t, requestAPI(f.mux, "POST", other, session, "review", body), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "review", `{"revision":0,"rating":"again"}`), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "stale", body), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "early", `{"revision":1,"rating":"again"}`), 409)
	if study := get(session, "?deck=One"); study.Due != 0 || study.NextDueAt == nil || study.Now.IsZero() || !study.NextDueAt.After(study.Now) {
		t.Fatalf("review did not advance schedule: %+v", study)
	}
	page := readResult[storage.FlashcardPage](t, requestAPI(f.mux, "GET", "/api/v1/flashcards?deck=One", session, "", ""), 200)
	if len(page.Items) != 1 || page.Items[0].Deck != "One" {
		t.Fatal("reviewed card missing from full deck")
	}

	// Two devices answer the other card at revision zero. Only one can win.
	start := make(chan struct{})
	statuses := make(chan int, 2)
	for _, key := range []string{"device-a", "device-b"} {
		go func() {
			<-start
			statuses <- requestAPI(f.mux, "POST", other, session, key, body).Code
		}()
	}
	close(start)
	first, second := <-statuses, <-statuses
	if min(first, second) != http.StatusOK || max(first, second) != http.StatusConflict {
		t.Fatalf("concurrent reviews returned %d and %d", first, second)
	}
	if study := get(session, ""); study.Due != 0 || study.NewCount != 0 || study.Total != 2 {
		t.Fatalf("unexpected state after concurrent reviews: %+v", study)
	}

	if len(get(session, "?mode=practice&limit=1").Items) != 1 {
		t.Fatal("practice ignored the requested batch size")
	}
	const undo = `{"revision":1,"rating":"undo","reviewKey":"review"}`
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "missing-key", `{"revision":1,"rating":"undo"}`), 400)
	expectStatus(t, requestAPI(f.mux, "POST", review, testAPISessionToken, "undo", undo), 404)
	// The revision matches on both cards. Only the winning review key can undo.
	expectStatus(t, requestAPI(f.mux, "POST", other, session, "wrong-card", undo), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "wrong-key", strings.Replace(undo, `"review"`, `"stale"`, 1)), 409)
	for range 2 {
		w := requestAPI(f.mux, "POST", review, session, "undo", undo)
		if revision := readResult[map[string]int64](t, w, 200)["revision"]; revision != 2 {
			t.Fatalf("undo replay changed revision to %d", revision)
		}
	}
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "repeat", undo), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "old-device", body), 409)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "review", body), 200)
	if study := get(session, ""); study.Due != 1 || study.NewCount != 1 || len(study.Items) != 1 ||
		!study.Items[0].New || study.Items[0].Revision != 2 || study.Items[0].RememberSeconds != 86400 {
		t.Fatalf("undo did not restore the new card: %+v", study)
	}
	if len(get(session, "?mode=practice&deck=One").Items) != 0 {
		t.Fatal("undo should remove a first-time review from practice")
	}
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "corrected", `{"revision":2,"rating":"again"}`), 200)
	expectStatus(t, requestAPI(f.mux, "POST", review, session, "late", undo), 409)
	if study := get(session, ""); study.Due != 0 || study.NewCount != 0 {
		t.Fatalf("late undo overwrote the new answer: %+v", study)
	}
}

func TestFlashcardImport(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "synthetic-import-session"
	testAccount(t, f, session)

	type importResult struct {
		Created int `json:"created"`
		Skipped int `json:"skipped"`
	}

	const payload = `{"cards":[
		{"deck":"Spanish","front":"el gato","back":"кот","accent":"teal","pronunciation":"эль гато","hint":"животное","examples":[{"text":"El gato duerme.","highlight":"gato","translation":"Кот спит."}],"note":"Мужской род"},
		{"deck":"Spanish","front":"el perro","back":"собака"},
		{"deck":"Spanish","front":" el gato ","back":"дубликат внутри пачки"}
	]}`

	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", "", "unauth", payload), http.StatusUnauthorized)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "", payload), http.StatusBadRequest)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "empty", `{"cards":[]}`), http.StatusBadRequest)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "unknown", `{"cards":[{"deck":"D","front":"F","back":"B","extra":1}]}`), http.StatusBadRequest)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "bad-accent", `{"cards":[{"deck":"D","front":"F","back":"B","accent":"red"}]}`), http.StatusBadRequest)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "bad-highlight", `{"cards":[{"deck":"D","front":"F","back":"B","examples":[{"text":"Hello","highlight":"missing"}]}]}`), http.StatusBadRequest)

	first := readResult[importResult](t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "batch-1", payload), http.StatusOK)
	if first != (importResult{Created: 2, Skipped: 1}) {
		t.Fatalf("unexpected first import result: %+v", first)
	}
	// Idempotent replay returns the exact same receipt without creating duplicates.
	replay := readResult[importResult](t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "batch-1", payload), http.StatusOK)
	if replay != first {
		t.Fatalf("unexpected replay result: %+v", replay)
	}
	// Reusing an idempotency key with a different body fails with conflict.
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "batch-1", `{"cards":[{"deck":"Spanish","front":"la casa","back":"дом"}]}`), http.StatusConflict)

	// Re-importing existing cards with a new key skips all duplicates.
	second := readResult[importResult](t, requestAPI(f.mux, "POST", "/api/v1/flashcards/import", session, "batch-2", `{"cards":[
		{"deck":"Spanish","front":"el gato","back":"кот"},
		{"deck":"Spanish","front":"la casa","back":"дом"}
	]}`), http.StatusOK)
	if second != (importResult{Created: 1, Skipped: 1}) {
		t.Fatalf("unexpected second import result: %+v", second)
	}

	page := readResult[storage.FlashcardPage](t, requestAPI(f.mux, "GET", "/api/v1/flashcards?deck=Spanish", session, "", ""), http.StatusOK)
	if len(page.Items) != 3 {
		t.Fatalf("expected 3 cards, got %+v", page.Items)
	}
	if page.Items[0].Front != "el gato" || page.Items[0].Accent != "teal" || len(page.Items[0].Examples) != 1 || page.Items[0].Examples[0].Highlight != "gato" {
		t.Fatalf("unexpected imported card details: %+v", page.Items[0])
	}
	// Account isolation: the default account has no cards from this import.
	other := readResult[storage.FlashcardPage](t, requestAPI(f.mux, "GET", "/api/v1/flashcards", testAPISessionToken, "", ""), http.StatusOK)
	if len(other.Items) != 0 {
		t.Fatalf("imported cards leaked to another account: %+v", other.Items)
	}
}

func TestEnableFlashcardsPage(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "synthetic-flashcards-page-session"
	testAccount(t, f, session)

	type summaryResponse struct {
		Version       string `json:"version"`
		Unchanged     bool   `json:"unchanged"`
		HasFlashcards bool   `json:"hasFlashcards"`
	}
	type pageResponse struct {
		Created       bool `json:"created"`
		HasFlashcards bool `json:"hasFlashcards"`
	}

	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/page", "", "", ""), http.StatusUnauthorized)
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/page?x=1", session, "", ""), http.StatusBadRequest)

	before := readResult[summaryResponse](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", session, "", ""), http.StatusOK)
	if before.HasFlashcards {
		t.Fatalf("expected new account to start without flashcards page: %+v", before)
	}

	first := readResult[pageResponse](t, requestAPI(f.mux, "POST", "/api/v1/flashcards/page", session, "", ""), http.StatusOK)
	if !first.Created || !first.HasFlashcards {
		t.Fatalf("unexpected first enable result: %+v", first)
	}
	second := readResult[pageResponse](t, requestAPI(f.mux, "POST", "/api/v1/flashcards/page", session, "", ""), http.StatusOK)
	if second.Created || !second.HasFlashcards {
		t.Fatalf("unexpected second enable result: %+v", second)
	}

	after := readResult[summaryResponse](t, requestAPI(f.mux, "GET", "/api/v1/content-summary?since="+before.Version, session, "", ""), http.StatusOK)
	if after.Unchanged || !after.HasFlashcards || after.Version == before.Version {
		t.Fatalf("expected updated summary with hasFlashcards=true, got %+v", after)
	}

	// Account isolation: enabling flashcards for one user does not affect another.
	other := readResult[summaryResponse](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", testAPISessionToken, "", ""), http.StatusOK)
	if other.HasFlashcards {
		t.Fatalf("flashcards page leaked to another account: %+v", other)
	}
}
