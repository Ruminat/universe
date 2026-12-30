package main

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"universe-api/internal/storage"
)

func TestUniverseAPITripAndMedicalEdits(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-trip-editor"
	testAccount(t, f, otherToken)
	trip := "/api/v1/content/trip/example"
	event := "/api/v1/content/event/example-item"
	move := `{"revision":0,"fields":{"tripId":"example","item":{"kind":"train","date":"2026-01-01","from":"A","to":"B"}}}`
	expectStatus(t, requestAPI(f.mux, "PATCH", event, testAPISessionToken, "orphan", move), 400)
	createdTrip := readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", trip, testAPISessionToken, "trip",
		`{"revision":0,"fields":{"title":"Trip","from":"2026-01-01","to":null,"summary":"Synthetic"}}`), 200)
	expectStatus(t, requestAPI(f.mux, "PATCH", event, testAPISessionToken, "valid-trip-item", move), 200)
	expectStatus(t, requestAPI(f.mux, "PATCH", event, otherToken, "valid-trip-item", move), 400)
	expectStatus(t, requestAPI(f.mux, "PATCH", trip, otherToken, "trip", `{"revision":0,"fields":{"title":"Other trip","from":"2026-01-01","to":null,"summary":"Synthetic"}}`), 200)
	expectStatus(t, requestAPI(f.mux, "PATCH", event, otherToken, "valid-trip-item", move), 200)
	otherTrip := readResult[contentRecord](t, requestAPI(f.mux, "GET", trip, otherToken, "", ""), 200)
	if !strings.Contains(string(otherTrip.Body), "Other trip") {
		t.Fatal("trip read selected another account's trip")
	}
	expectStatus(t, requestAPI(f.mux, "PATCH", event+"-invalid", testAPISessionToken, "invalid-url", `{"revision":0,"fields":{"tripId":"example","item":{"kind":"other","title":"Item","map":"javascript:alert(1)"}}}`), 400)
	expectStatus(t, requestAPI(f.mux, "PATCH", trip, testAPISessionToken, "raw-items", `{"revision":0,"fields":{"items":[]}}`), 400)
	items := readResult[struct{ Items []contentRecord }](t, requestAPI(f.mux, "GET", "/api/v1/content/event?tripId=example", testAPISessionToken, "", ""), 200)
	if len(items.Items) != 1 || items.Items[0].ID != "example-item" {
		t.Fatal("trip items missing")
	}
	seedEvent := storage.Content{
		Kind: storage.Event, ID: "example-item", Revision: items.Items[0].Revision,
		Body: json.RawMessage(`{"tripId":"example","future":{"ref":1},"item":{"kind":"train","date":"2026-01-01","from":"A","to":"B","note":"Remove me","platform":{"number":"4A"}}}`),
	}
	eventRevision, err := f.universe.PutContent(t.Context(), seedEvent)
	if err != nil {
		t.Fatal(err)
	}
	editedEvent := strings.Replace(move, `"revision":0`, `"revision":`+strconv.FormatInt(eventRevision, 10), 1)
	change := requestAPI(f.mux, "PATCH", event, testAPISessionToken, "edit-stored-event", editedEvent)
	expectStatus(t, change, 200)
	replay := requestAPI(f.mux, "PATCH", event, testAPISessionToken, "edit-stored-event", editedEvent)
	if change.Body.String() != replay.Body.String() || replay.Code != 200 {
		t.Fatal("retry changed the event edit response")
	}
	record := readResult[contentRecord](t, requestAPI(f.mux, "GET", event, testAPISessionToken, "", ""), 200)
	if !strings.Contains(string(record.Body), `"platform":{"number":"4A"}`) ||
		!strings.Contains(string(record.Body), `"future":{"ref":1}`) || strings.Contains(string(record.Body), `"note"`) {
		t.Fatal("event replacement did not preserve extension data or clear the note")
	}
	rollback := func(path string, revision int64, key string, status int) {
		t.Helper()
		body := jsonBody(t, map[string]int64{"revision": revision, "targetRevision": 0})
		expectStatus(t, requestAPI(f.mux, "POST", path+"/rollback", testAPISessionToken, key, body), status)
	}
	rollback(trip, createdTrip["revision"], "trip-still-has-events", 409)
	rollback(event, record.Revision, "remove-own-event", 200)
	rollback(trip, createdTrip["revision"], "remove-own-trip", 200)
	expectStatus(t, requestAPI(f.mux, "GET", event, otherToken, "", ""), 200)

	medicine := "/api/v1/content/medicine/medicine"
	seed := storage.Content{Kind: storage.Medicine, ID: "medicine", Body: json.RawMessage(`{"topics":[{"id":"check","title":"Check"}],"labs":[{"id":"lab"}],"timeline":[{"date":"2026-01-03","topic":"check","title":"Initial","text":"Synthetic","place":"Remove me","referenceCode":"future-v2"}]}`)}
	baseline, err := f.universe.PutContent(t.Context(), seed)
	if err != nil {
		t.Fatal(err)
	}
	type recordPage struct {
		Revision int64
		Items    []medicalEntry
	}
	records := readResult[recordPage](t, requestAPI(f.mux, "GET", medicine+"/records", testAPISessionToken, "", ""), 200)
	empty := readResult[recordPage](t, requestAPI(f.mux, "GET", medicine+"/records", otherToken, "", ""), 200)
	if empty.Revision != 0 || empty.Items == nil || len(empty.Items) != 0 {
		t.Fatal("new account did not receive an empty medical timeline")
	}
	if len(records.Items) != 1 || !medicalID.MatchString(records.Items[0].ID) {
		t.Fatal("missing imported record ID")
	}
	edit := jsonBody(t, map[string]any{"revision": baseline, "record": medicalRecord{Date: "2026-01-03", Topic: "check", Title: "Updated", Text: "Synthetic"}})
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+"/records/"+records.Items[0].ID, otherToken, "med-edit", edit), 409)
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+"/records/"+records.Items[0].ID, testAPISessionToken, "med-edit", edit), 200)
	edited := readResult[recordPage](t, requestAPI(f.mux, "GET", medicine+"/records", testAPISessionToken, "", ""), 200)
	item := readResult[contentRecord](t, requestAPI(f.mux, "GET", medicine, testAPISessionToken, "", ""), 200)
	if len(edited.Items) != 1 || edited.Items[0].ID != records.Items[0].ID ||
		!strings.Contains(string(edited.Items[0].Body), "Updated") || !strings.Contains(string(item.Body), "labs") ||
		!strings.Contains(string(edited.Items[0].Body), `"referenceCode":"future-v2"`) || strings.Contains(string(edited.Items[0].Body), `"place"`) {
		t.Fatal("medical edit lost identity or unrelated fields")
	}
	searched := readResult[recordPage](t, requestAPI(f.mux, "GET", medicine+"/records?q=uPdAtEd", testAPISessionToken, "", ""), 200)
	absent := readResult[recordPage](t, requestAPI(f.mux, "GET", medicine+"/records?q=missing", testAPISessionToken, "", ""), 200)
	if len(searched.Items) != 1 || len(absent.Items) != 0 {
		t.Fatal("medical search did not filter the timeline")
	}
	addDocument := jsonBody(t, map[string]any{
		"revision":   edited.Revision,
		"record":     medicalRecord{Date: "2026-01-03", Topic: "check", Title: "Updated", Text: "Synthetic", Document: "Synthetic report"},
		"attachment": medicalAttachment{Name: "Synthetic report", URL: "https://drive.google.com/file/d/synthetic/view"},
	})
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+"/records/"+records.Items[0].ID, testAPISessionToken, "med-attach", addDocument), 200)
	updated := readResult[contentRecord](t, requestAPI(f.mux, "GET", medicine, testAPISessionToken, "", ""), 200)
	if !strings.Contains(string(updated.Body), `"newDriveDocuments":[{"name":"Synthetic report"`) {
		t.Fatal("attachment and record were not saved together")
	}

	badWrites := []string{
		`{"revision":1,"fields":{"title":"A","bad":true}}`,
		`{"revision":1,"fields":{"title":"A"}}{}`,
		`{"revision":1,"fields":null}`,
	}
	for _, body := range badWrites {
		expectStatus(t, requestAPI(f.mux, "PATCH", trip, testAPISessionToken, "bad", body), 400)
	}
}

func TestCatalogEditRetainsFieldsByEntryID(t *testing.T) {
	t.Parallel()
	edit, err := typedContentEdit(storage.Catalog, "example",
		json.RawMessage(`{"entries":[{"id":"b","title":"B"},{"id":"a","title":"A"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	body, err := edit(json.RawMessage(`{"title":"Keep group","entries":[{"id":"a","title":"old","note":"drop","extra":"A"},{"id":"b","title":"old","extra":"B"},{"id":"removed","title":"old","extra":"deleted"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	const expected = `{"entries":[{"extra":"B","id":"b","title":"B"},{"extra":"A","id":"a","title":"A"}],"title":"Keep group"}`
	if string(body) != expected {
		t.Fatalf("entries did not keep their extension fields by ID: %s", body)
	}
}

func TestFirstRecordsInEmptySections(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const token = "synthetic-first-record"
	testAccount(t, f, token)
	for _, entry := range []struct{ path, body, expected string }{
		{"billing/billing", `{"fields":{"oneLine":"Synthetic address"},"revision":0}`, `"fields":[]`},
		{"naming/naming", `{"fields":{"rules":[{"title":"New rule","text":"Example"}]},"revision":0}`, `"examples":[]`},
		{"politics/politics", `{"fields":{"label":"Personal notes"},"revision":0}`, `"sections":[]`},
	} {
		path := "/api/v1/content/" + entry.path
		key := strings.ReplaceAll(entry.path, "/", "-")
		expectStatus(t, requestAPI(f.mux, "PATCH", path, token, key+"-empty", `{"fields":{},"revision":0}`), 400)
		expectStatus(t, requestAPI(f.mux, "PATCH", path, token, key, entry.body), 200)
		record := readResult[contentRecord](t, requestAPI(f.mux, "GET", path, token, "", ""), 200)
		if !strings.Contains(string(record.Body), entry.expected) {
			t.Fatal("missing empty collection in first section")
		}
		expectStatus(t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 404)
	}
	const medicine = "/api/v1/content/medicine/medicine"
	const id = "/records/record-00112233445566778899aabbccddeeff"
	const first = `{"revision":0,"record":{"date":"2042-01-01","topic":"general","title":"First personal record","text":"Synthetic note"}}`
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+id, token, "first-medical", strings.Replace(first, "general", "unknown", 1)), 400)
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+id, token, "first-medical", first), 200)
	record := readResult[contentRecord](t, requestAPI(f.mux, "GET", medicine, token, "", ""), 200)
	if !strings.Contains(string(record.Body), `"title":"First personal record"`) ||
		!strings.Contains(string(record.Body), `"topics":[{"id":"general"`) || strings.Contains(string(record.Body), `"kidney"`) {
		t.Fatal("first medical write did not create a minimal personal timeline")
	}
	expectStatus(t, requestAPI(f.mux, "GET", medicine, testAPISessionToken, "", ""), 404)
	removed := readResult[map[string]int64](t, requestAPI(f.mux, "POST", medicine+"/rollback", token, "remove-first-medical",
		jsonBody(t, map[string]int64{"revision": record.Revision, "targetRevision": 0})), 200)["revision"]
	empty := readResult[struct {
		Revision int64
		Items    []medicalEntry
	}](t, requestAPI(f.mux, "GET", medicine+"/records", token, "", ""), 200)
	if empty.Revision != removed || empty.Items == nil || len(empty.Items) != 0 {
		t.Fatal("empty timeline did not retain the revision of the rollback")
	}
	recreate := strings.Replace(first, `"revision":0`, `"revision":`+strconv.FormatInt(removed, 10), 1)
	expectStatus(t, requestAPI(f.mux, "PATCH", medicine+id, token, "new-first-medical", recreate), 200)
}
