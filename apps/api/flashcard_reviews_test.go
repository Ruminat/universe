package main

import (
	"strconv"
	"strings"
	"testing"
	"universe-api/internal/storage"
)

const reviewsPath = "/api/v1/flashcards/reviews"

func createReviewCard(t *testing.T, f universeFixture, user, front string) string {
	t.Helper()
	id, err := f.universe.CreateFlashcard(t.Context(), storage.Request{UserID: user, Actor: "user"},
		storage.FlashcardDraft{FlashcardText: storage.FlashcardText{Deck: "Test", Front: front, Back: "Answer"}})
	if err != nil {
		t.Fatal(err)
	}
	return strconv.FormatInt(id, 10)
}

func TestFlashcardBatchReplaysAcrossSingleAndBatchWithUndo(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "batch-session"
	user := testAccount(t, f, session)
	id := createReviewCard(t, f, user, "One")
	other := createReviewCard(t, f, user, "Two")
	path := "/api/v1/flashcards/" + id + "/review"
	expectStatus(t, requestAPI(f.mux, "POST", path, session, "one", `{"revision":0,"rating":"remember"}`), 200)
	body := `{"reviews":[
		{"key":"one","id":` + id + `,"revision":0,"rating":"remember"},
		{"key":"undo","id":` + id + `,"revision":1,"rating":"undo","reviewKey":"one"},
		{"key":"stale","id":` + id + `,"revision":0,"rating":"again"},
		{"key":"two","id":` + other + `,"revision":0,"rating":"again"}]}`
	expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, "", "", body), 401)
	foreign := readResult[[]reviewReceipt](t, requestAPI(f.mux, "POST", reviewsPath, testAPISessionToken, "", body), 200)
	for _, receipt := range foreign {
		if receipt.Status != "missing" || receipt.Revision != nil {
			t.Fatalf("foreign receipt: %+v", receipt)
		}
	}
	for range 2 {
		w := requestAPI(f.mux, "POST", reviewsPath, session, "", body)
		want := `[{"key":"one","status":"saved","revision":1},{"key":"undo","status":"saved","revision":2},{"key":"stale","status":"conflict","revision":2},{"key":"two","status":"saved","revision":1}]`
		if w.Code != 200 || strings.TrimSpace(w.Body.String()) != want {
			t.Fatalf("HTTP %d: %s", w.Code, w.Body.String())
		}
	}
	expectStatus(t, requestAPI(f.mux, "POST", path, session, "undo", `{"revision":1,"rating":"undo","reviewKey":"one"}`), 200)
	expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, session, "", strings.Replace(body, "remember", "again", 1)), 409)
}

func TestFlashcardBatchValidatesBeforeWriting(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "batch-validation"
	id := createReviewCard(t, f, testAccount(t, f, session), "Test")
	first := `{"key":"first","id":` + id + `,"revision":0,"rating":"again"}`
	entries := []string{first}
	for i := 1; i < 26; i++ {
		entries = append(entries, strings.Replace(first, "first", strconv.Itoa(i), 1))
	}
	for _, items := range []string{
		"", strings.Join(entries, ","), first + "," + first,
		first + `,{"id":1,"key":"b","rating":"again"}`,
		first + `,{"id":0,"key":"b","revision":0,"rating":"again"}`,
		first + `,{"id":1,"key":"b","revision":1,"rating":"undo"}`,
		first + `,{"id":1,"key":"b","revision":0,"rating":"bad"}`,
		first + `,{"id":1,"key":"b","revision":0,"rating":"again","userId":"other"}`,
	} {
		expectStatus(t, requestAPI(f.mux, "POST", reviewsPath, session, "", `{"reviews":[`+items+`]}`), 400)
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/v1/flashcards/"+id+"/review", session, "fresh", `{"revision":0,"rating":"remember"}`), 200)
}
