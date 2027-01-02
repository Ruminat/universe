package main

import (
	"strings"
	"testing"
	"time"
)

const (
	activityPath = "/api/v1/flashcards/activity"
	zonePath     = activityPath + "/zone"
	studyPath    = "/api/v1/flashcards/study"
)

func TestFlashcardActivityAccessAndQueueAfterDisable(t *testing.T) {
	t.Setenv("UNIVERSE_FLASHCARD_ACTIVITY", "person@example.test")
	f := testUniverse(t)
	const other = "other-activity-session"
	testAccount(t, f, other)
	expectStatus(t, requestAPI(f.mux, "GET", activityPath, "", "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", activityPath, other, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "PUT", zonePath, other, "zone", `{"revision":0,"timeZone":"UTC"}`), 404)

	type capability struct {
		Activity *struct{ Started bool }
	}
	study := func(f universeFixture, token string) capability {
		t.Helper()
		return readResult[capability](t, requestAPI(f.mux, "GET", studyPath, token, "", ""), 200)
	}
	if status := study(f, testAPISessionToken).Activity; status == nil || status.Started {
		t.Fatalf("pilot capability before enrollment: %+v", status)
	}
	if status := study(f, other).Activity; status != nil {
		t.Fatalf("capability exposed outside pilot: %+v", status)
	}
	response := requestAPI(f.mux, "GET", activityPath, testAPISessionToken, "", "")
	expectStatus(t, response, 200)
	if strings.TrimSpace(response.Body.String()) != `{"started":false}` || response.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("unexpected pre-enrollment response: %q, cache-control %q", response.Body, response.Header().Get("Cache-Control"))
	}
	agent := readResult[struct{ Token string }](t, requestAPI(f.mux, "POST", "/api/v1/agents", testAPISessionToken,
		"flashcards-agent", `{"scopes":["read:trip"],"lifetimeSeconds":600}`), 201)
	expectStatus(t, requestAPI(f.mux, "GET", "/internal/v1/flashcards/activity", agent.Token, "", ""), 404)
	expectStatus(t, requestAPI(f.mux, "PUT", "/internal/v1/flashcards/activity/zone", agent.Token, "zone", `{"revision":0,"timeZone":"UTC"}`), 404)

	const zone = `{"revision":0,"timeZone":"UTC"}`
	expectStatus(t, requestAPI(f.mux, "PUT", zonePath, testAPISessionToken, "zone", zone), 200)
	if status := study(f, testAPISessionToken).Activity; status == nil || !status.Started {
		t.Fatalf("pilot capability after enrollment: %+v", status)
	}
	var owner string
	if err := f.db.QueryRowContext(t.Context(), "SELECT id FROM users WHERE legacy_owner = 1").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	id := createReviewCard(t, f, owner, "An answer awaiting sync")

	t.Setenv("UNIVERSE_FLASHCARD_ACTIVITY", "")
	off := newUniverseFixture(t, f.universe, f.db)
	expectStatus(t, requestAPI(off.mux, "GET", activityPath, testAPISessionToken, "", ""), 404)
	expectStatus(t, requestAPI(off.mux, "PUT", zonePath, testAPISessionToken, "next-zone", zone), 404)
	if status := study(off, testAPISessionToken).Activity; status != nil {
		t.Fatalf("capability exposed after flag disabled: %+v", status)
	}
	const stamp = "2026-06-02T08:00:00.000Z"
	const round = "01fa092a-e73e-44a9-9f06-c1edd6b8d0cf"
	pending := `{"sentAt":"` + stamp + `","reviews":[{"id":` + id + `,"key":"pending","revision":0,` +
		`"rating":"again","answeredAt":"` + stamp + `","round":"` + round + `","roundSize":1}]}`
	receipts := readResult[[]reviewReceipt](t, requestAPI(off.mux, "POST", reviewsPath, testAPISessionToken, "", pending), 200)
	if len(receipts) != 1 || receipts[0].Status != "saved" {
		t.Fatalf("pending answer was not drained: %+v", receipts)
	}
	var events int
	if err := f.db.QueryRowContext(t.Context(), `SELECT count(*) FROM flashcard_activity_events WHERE user_id = ? AND request_key = 'pending'`, owner).
		Scan(&events); err != nil || events != 1 {
		t.Fatalf("accepted answer journal count %d, %v", events, err)
	}
}

func TestFlashcardActivityZoneRevisionAndDateMismatch(t *testing.T) {
	t.Setenv("UNIVERSE_FLASHCARD_ACTIVITY", "*")
	f := testUniverse(t)
	const sample = "zone-change-session"
	testAccount(t, f, sample)
	setZone := func(key, body string) int64 {
		t.Helper()
		return readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PUT", zonePath, sample, key, body), 200).Revision
	}
	const zone = `{"revision":0,"timeZone":"Pacific/Kiritimati"}`
	for range 2 {
		if rev := setZone("start", zone); rev != 1 {
			t.Fatalf("initial or replayed zoning revision %d, want 1", rev)
		}
	}
	conflict := readResult[struct {
		Error    string
		Revision int64
	}](t, requestAPI(f.mux, "PUT", zonePath, sample, "stale", zone), 409)
	if conflict.Error != "revision conflict" || conflict.Revision != 1 {
		t.Fatalf("unexpected revision conflict: %+v", conflict)
	}
	// These zones are 26 hours apart, so there is no instant with a shared date.
	mismatch := readResult[struct {
		Error, CurrentDate, RequestedDate string
		NextAllowedAt                     *time.Time
	}](t, requestAPI(f.mux, "PUT", zonePath, sample, "mismatch", `{"revision":1,"timeZone":"Etc/GMT+12"}`), 409)
	if mismatch.Error != "activity zone date mismatch" || mismatch.CurrentDate == "" ||
		mismatch.RequestedDate == "" || mismatch.CurrentDate == mismatch.RequestedDate || mismatch.NextAllowedAt != nil {
		t.Fatalf("unexpected zone date conflict: %+v", mismatch)
	}
	if rev := setZone("same-date", `{"revision":1,"timeZone":"Etc/GMT-14"}`); rev != 2 {
		t.Fatalf("revision after successful zone update: %d, want 2", rev)
	}
}

func TestFlashcardActivitySummaryRoundIsolatedByAccount(t *testing.T) {
	t.Setenv("UNIVERSE_FLASHCARD_ACTIVITY", "*")
	f := testUniverse(t)
	const first = "first-activity-session"
	const second = "second-activity-session"
	owner := testAccount(t, f, first)
	testAccount(t, f, second)
	for _, token := range []string{first, second} {
		expectStatus(t, requestAPI(f.mux, "PUT", zonePath, token, "start", `{"revision":0,"timeZone":"UTC"}`), 200)
	}
	id := createReviewCard(t, f, owner, "An answer in the first account")
	const round = "01fa092a-e73e-44a9-9f06-c1edd6b8d0cf"
	answer := `{"reviews":[{"id":` + id + `,"key":"answer","revision":0,"rating":"again","round":"` + round + `","roundSize":1}]}`
	expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, first, "", answer), 200)
	type day struct {
		Date                                   string
		Tracked                                bool
		Answers, Unique, Practice, DatedBySync int
	}
	type summary struct {
		Started                  bool
		Revision, LifetimeUnique int
		TimeZone, LocalDate      string
		Days                     []day
		Round                    *struct {
			ID                    string
			Accepted, DatedBySync int
			Complete              bool
		}
	}
	getSummary := func(token string) summary {
		t.Helper()
		return readResult[summary](t, requestAPI(f.mux, "GET", activityPath+"?round="+round, token, "", ""), 200)
	}
	one := getSummary(first)
	if !one.Started || one.Revision != 1 || one.TimeZone != "UTC" || one.LifetimeUnique != 1 || len(one.Days) != 28 ||
		one.Round == nil || one.Round.ID != round || one.Round.Accepted != 1 || !one.Round.Complete || one.Round.DatedBySync != 1 {
		t.Fatalf("unexpected activity summary: %+v", one)
	}
	if got := one.Days[27]; got != (day{Date: one.LocalDate, Tracked: true, Answers: 1, Unique: 1, DatedBySync: 1}) {
		t.Fatalf("unexpected active day: %+v", got)
	}
	two := getSummary(second)
	if !two.Started || two.LifetimeUnique != 0 || two.Round != nil || len(two.Days) != 28 || two.Days[27].Answers != 0 {
		t.Fatalf("activity leaked across accounts: %+v", two)
	}
}

func TestFlashcardActivityMonthQuery(t *testing.T) {
	t.Setenv("UNIVERSE_FLASHCARD_ACTIVITY", "*")
	f := testUniverse(t)
	const month = activityPath + "?month=2026-02"
	if body := strings.TrimSpace(requestAPI(f.mux, "GET", month, testAPISessionToken, "", "").Body.String()); body != `{"started":false}` {
		t.Fatalf("month before enrollment: %s", body)
	}
	expectStatus(t, requestAPI(f.mux, "PUT", zonePath, testAPISessionToken, "start", `{"revision":0,"timeZone":"UTC"}`), 200)
	result := readResult[struct {
		Started bool
		Month   string
		Days    []struct{ Date string }
	}](t, requestAPI(f.mux, "GET", month, testAPISessionToken, "", ""), 200)
	if !result.Started || result.Month != "2026-02" || len(result.Days) != 28 || result.Days[27].Date != "2026-02-28" {
		t.Fatalf("unexpected month: %+v", result)
	}
	for _, query := range []string{
		"?month=", "?month=2026-13", "?month=2026-02&month=2026-03",
		"?month=2026-02&round=01fa092a-e73e-44a9-9f06-c1edd6b8d0cf",
	} {
		expectStatus(t, requestAPI(f.mux, "GET", activityPath+query, testAPISessionToken, "", ""), 400)
	}
}
