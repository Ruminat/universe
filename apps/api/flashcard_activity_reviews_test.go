package main

import (
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func TestFlashcardActivityBatchReceipts(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "activity-batch-session"
	user := testAccount(t, f, session)
	if _, err := f.universe.SetFlashcardActivityZone(t.Context(), storage.Request{UserID: user, Actor: "user"},
		0, "UTC", time.Now().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	id := createReviewCard(t, f, user, "One")
	path := "/api/v1/flashcards/" + id
	const sentAt = "2026-06-02T08:00:01.000Z"
	const answeredAt = "2026-06-02T08:00:00.000Z"
	const round = "01fa092a-e73e-44a9-9f06-c1edd6b8d0cf"
	const body = `{"revision":0,"rating":"again","answeredAt":"` + answeredAt + `","round":"` + round + `","roundSize":1}`
	expectStatus(t, requestAPI(f.mux, "POST", path+"/review", session, "answer", body), 400)
	answer := `{"sentAt":"` + sentAt + `","reviews":[{"id":` + id + `,"key":"answer",` + body[1:] + `]}`
	practice := `{"reviews":[{"id":` + id + `,"key":"practice","revision":0,"rating":"remember","mode":"practice","answeredAt":"unavailable"}]}`
	assert := func(body, want string) {
		t.Helper()
		w := requestAPI(f.mux, "POST", reviewsPath, session, "", body)
		if w.Code != 200 || strings.TrimSpace(w.Body.String()) != want {
			t.Fatalf("HTTP %d: %s, want %s", w.Code, w.Body, want)
		}
	}
	assert(answer, `[{"key":"answer","status":"saved","revision":1}]`)
	replay := strings.Replace(answer, `"sentAt":"`+sentAt+`"`, `"sentAt":"bad-clock","clockUncertainKeys":["answer"]`, 1)
	assert(replay, `[{"key":"answer","status":"saved","revision":1}]`)
	changed := strings.Replace(answer, `"roundSize":1`, `"roundSize":2`, 1)
	expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, session, "", changed), 409)
	assert(practice, `[{"key":"practice","status":"saved","revision":1}]`)
	stale := `{"reviews":[{"id":` + id + `,"key":"stale","revision":0,"rating":"again","answeredAt":"` + answeredAt + `"}]}`
	assert(stale, `[{"key":"stale","status":"conflict","revision":1}]`)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, session, "", ""), 204)
	undo := `{"reviews":[{"id":` + id + `,"key":"undo","revision":1,"rating":"undo","reviewKey":"answer","activityUndo":true},` +
		`{"id":` + id + `,"key":"undo-practice","revision":0,"rating":"undo","reviewKey":"practice","mode":"practice"}]}`
	for range 2 {
		assert(undo, `[{"key":"undo","status":"undone-deleted"},{"key":"undo-practice","status":"undone-deleted"}]`)
	}
	assert(answer, `[{"key":"answer","status":"saved","revision":1}]`)
}

func TestFlashcardActivityBatchRejectsInvalidMetadataBeforeWriting(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "activity-validation"
	id := createReviewCard(t, f, testAccount(t, f, session), "One")
	answer := `{"id":` + id + `,"key":"first","revision":0,"rating":"again","answeredAt":"2026-06-02T08:00:00.000Z"}`
	base := `{"reviews":[` + answer + `]`
	for _, body := range []string{
		base + `,"clockUncertainKeys":["unknown"]}`,
		base + `,"clockUncertainKeys":["first","first"]}`,
		strings.Replace(base, `,"answeredAt":"2026-06-02T08:00:00.000Z"`, "", 1) + `,"clockUncertainKeys":["first"]}`,
		`{"reviews":[` + answer + `,{"id":1,"key":"bad","revision":0,"rating":"again","roundSize":1}]}`,
		`{"reviews":[` + answer + `,{"id":1,"key":"bad","revision":0,"rating":"again","round":"not-a-uuid"}]}`,
		`{"reviews":[` + answer + `,{"id":1,"key":"bad","revision":0,"rating":"again","mode":"free"}]}`,
		`{"reviews":[` + answer + `,{"id":1,"key":"bad","revision":0,"rating":"again","activityUndo":true}]}`,
		`{"reviews":[` + answer + `,{"id":1,"key":"bad","revision":1,"rating":"undo","reviewKey":"first","answeredAt":"bad"}]}`,
	} {
		expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, session, "", body), 400)
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/"+id+"/review", session, "fresh", `{"revision":0,"rating":"again"}`), 200)
}
