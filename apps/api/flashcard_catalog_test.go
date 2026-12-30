package main

import (
	"net/http"
	"net/url"
	"reflect"
	"strconv"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func TestFlashcardCatalogSearch(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "flashcard-catalog-session"
	owner := storage.Request{UserID: testAccount(t, f, session), Actor: "user"}
	other := storage.Request{UserID: testAccount(t, f, "other-catalog-session"), Actor: "user"}
	add := func(request storage.Request, deck, front, back string) int64 {
		t.Helper()
		id, err := f.universe.CreateFlashcard(t.Context(), request, storage.FlashcardDraft{
			FlashcardText: storage.FlashcardText{Deck: deck, Front: front, Back: back},
		})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	first := add(owner, "Лес", "Кто прячется под листьями?", "ЁЖ и Café")
	fox := add(owner, "Лес", "Лиса", "Fox")
	add(other, "Лес", "ЁЖ", "Ёж")
	second := add(owner, "Лес", "Как выглядит Ёж?", "DÉJÀ %_")
	add(owner, "Сад", "Ёж в саду", "Hedgehog")
	if _, err := f.universe.ReviewFlashcard(t.Context(), owner, first, 0, "remember", time.Now()); err != nil {
		t.Fatal(err)
	}

	catalog := func(query string, after int64, want []int64, next int64) {
		t.Helper()
		params := url.Values{
			"deck": {"Лес"}, "q": {query}, "limit": {"1"}, "after": {strconv.FormatInt(after, 10)},
		}
		response := requestAPI(f.mux, "GET", "/api/v1/flashcards?"+params.Encode(), session, "", "")
		page := readResult[storage.FlashcardPage](t, response, http.StatusOK)
		ids := make([]int64, 0, len(page.Items))
		for _, card := range page.Items {
			ids = append(ids, card.ID)
		}
		if page.Items == nil || !reflect.DeepEqual(ids, want) || page.NextAfter != next {
			t.Fatalf("search %q after %d: got %+v, want IDs %v and cursor %d", query, after, page, want, next)
		}
	}
	catalog("  ёж  ", 0, []int64{first}, first)
	catalog("ёж", first, []int64{second}, 0)
	catalog("CAFE\u0301", 0, []int64{first}, 0)
	catalog("fOX", 0, []int64{fox}, 0)
	catalog("%_", 0, []int64{second}, 0)
	catalog("Hedgehog", 0, []int64{}, 0)
}
