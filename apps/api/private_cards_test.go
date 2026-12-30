package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"universe-api/internal/storage"
	"universe-api/internal/vaultenvelope"
)

func TestVaultAppearance(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const root = "/api/v1/cards"
	const other = "synthetic-other-vault-appearance"
	testAccount(t, f, other)
	for _, tc := range []struct {
		path string
		blob string
	}{
		{root + "/device/11111111111111111111111111111111", `{"dk":"AAAAAAAA","ct":"fixture"}`},
		{root + "/pin/22222222222222222222222222222222", `{"dk":"AAAAAAAA","ct":"fixture"}`},
		{root + "/markdown/33333333333333333333333333333333", "# Заметка\nТекст"},
	} {
		path := tc.path
		t.Run(path, func(t *testing.T) {
			owner := func(method, url, body string) *httptest.ResponseRecorder {
				return requestAPI(f.mux, method, url, testAPISessionToken, "", body)
			}
			appearance := vaultenvelope.Appearance{Name: "Назначение", Icon: "folder", Color: "teal"}
			created := vaultDoc{Blob: tc.blob, Appearance: &appearance}
			expectStatus(t, owner("PUT", path, jsonBody(t, created)), 200)
			assertAppearance := func(want vaultenvelope.Appearance, rev int64) {
				t.Helper()
				id := path[strings.LastIndex(path, "/")+1:]
				for _, card := range readResult[[]storage.PrivateCard](t, owner("GET", root, ""), 200) {
					if card.ID == id && card.Appearance == want && card.Revision == rev {
						return
					}
				}
				t.Fatalf("card %s missing appearance %+v at revision %d", id, want, rev)
			}
			assertAppearance(appearance, 1)
			body := `{"name":"  Обновлено  ","icon":"airplane-tilt","color":"purple"}`
			expectStatus(t, requestAPI(f.mux, "PATCH", path, other, "", body), 404)
			expectStatus(t, owner("PATCH", path, `{"icon":"../bad"}`), 400)
			expectStatus(t, owner("PATCH", path, `{"color":"neon"}`), 400)
			expectStatus(t, owner("PATCH", path, jsonBody(t, vaultenvelope.Appearance{Name: strings.Repeat("Ж", 65)})), 400)
			want := vaultenvelope.Appearance{Name: "Обновлено", Icon: "airplane-tilt", Color: "purple"}
			if got := readResult[vaultenvelope.Appearance](t, owner("PATCH", path, body), 200); got != want {
				t.Fatalf("appearance: got %+v, want %+v", got, want)
			}
			doc := readResult[vaultDoc](t, owner("GET", path, ""), 200)
			if doc.Rev != 1 || doc.Blob != created.Blob || doc.Appearance != nil {
				t.Fatalf("appearance changed the document: %+v", doc)
			}
			expectStatus(t, owner("PUT", path, jsonBody(t, doc)), 200)
			assertAppearance(want, 2)
			expectStatus(t, owner("PATCH", path, `{"name":"","icon":"","color":""}`), 200)
			assertAppearance(vaultenvelope.Appearance{}, 2)
			expectStatus(t, owner("DELETE", path, `{"rev":2}`), 204)
			expectStatus(t, owner("PATCH", path, body), 404)
		})
	}
}

func TestPrivateCardsAPI(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const (
		root   = "/api/v1/cards"
		device = root + "/device/11111111111111111111111111111111"
		note   = root + "/markdown/22222222222222222222222222222222"
		pin    = root + "/pin/33333333333333333333333333333333"
		other  = "synthetic-private-cards-user"
	)
	testAccount(t, f, other)
	request := func(method, path, token, body string) *httptest.ResponseRecorder {
		return requestAPI(f.mux, method, path, token, "", body)
	}
	cards := func(token string) []storage.PrivateCard {
		t.Helper()
		return readResult[[]storage.PrivateCard](t, request("GET", root, token, ""), 200)
	}
	if got := cards(testAPISessionToken); got == nil || len(got) != 0 {
		t.Fatalf("fresh account: %v", got)
	}
	expectStatus(t, request("GET", root, "unauthorized", ""), 401)
	expectStatus(t, request("GET", "/internal/v1/cards", testAPISessionToken, ""), 401)
	expectStatus(t, request("PUT", device, testAPISessionToken, `{"rev":0,"blob":"not encrypted"}`), 400)
	expectStatus(t, request("PUT", note, testAPISessionToken, `{"rev":0,"blob":"**sample**"}`), 200)
	expectStatus(t, request("PUT", note, testAPISessionToken, `{"rev":0,"blob":"stale"}`), 409)
	first := jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","v":2,"ct":"fixture"}`})
	second := jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","v":1,"ct":"fixture"}`})
	conflict := jsonBody(t, vaultDoc{Blob: `{"dk":"BBBBBBBB","v":1,"ct":"fixture"}`})
	expectStatus(t, request("PUT", device, testAPISessionToken, first), 200)
	expectStatus(t, request("PUT", pin, testAPISessionToken, conflict), 409)
	expectStatus(t, request("PUT", pin, testAPISessionToken, second), 200)
	cookie := sessionCookie + "=" + testAPISessionToken
	status := readResult[sessionStatus](t, requestWithHeaders(f.mux, "GET", "/api/login/session", "", map[string]string{"Cookie": cookie}), 200)
	headers := map[string]string{"Cookie": cookie, "Origin": testAPIOrigin, sessionContextHeader: status.Context, "Content-Type": "application/json"}
	expectStatus(t, requestWithHeaders(f.mux, "PUT", root+"/pin/44444444444444444444444444444444", conflict, headers), 409)
	expectStatus(t, requestWithHeaders(f.mux, "PUT", root+"/pin/44444444444444444444444444444444", second, headers), 200)
	got := cards(testAPISessionToken)
	if len(got) != 4 || got[0].Kind != "markdown" || got[1].Fingerprint != "AAAAAAAA" || got[2].Kind != "pin" || got[3].Kind != "pin" {
		t.Fatalf("unexpected card metadata: %v", got)
	}
	if len(cards(other)) != 0 {
		t.Fatal("another account sees cards")
	}
	doc := readResult[vaultDoc](t, request("GET", note, other, ""), 200)
	if doc.Rev != 0 || doc.Blob != "" {
		t.Fatal("another account sees content")
	}
	expectStatus(t, request("PUT", note, other, `{"rev":0,"blob":"different note"}`), 200)
	doc = readResult[vaultDoc](t, request("GET", note, testAPISessionToken, ""), 200)
	if doc.Blob != "**sample**" {
		t.Fatal("other account overwrote the note")
	}
}

func TestSeparateCardKeyDoesNotReplaceSharedKey(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const (
		root        = "/api/v1/cards"
		independent = root + "/device/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		regular     = root + "/pin/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)
	headers := map[string]string{"Cookie": sessionCookie + "=" + testAPISessionToken, "Origin": testAPIOrigin, "Content-Type": "application/json"}
	status := readResult[sessionStatus](t, requestWithHeaders(f.mux, "GET", "/api/login/session", "", headers), 200)
	headers[sessionContextHeader] = status.Context
	put := func(path string, rev int64, dk string, code int) {
		t.Helper()
		body := jsonBody(t, vaultDoc{Rev: rev, Blob: `{"dk":"` + dk + `","ct":"fixture"}`})
		expectStatus(t, requestWithHeaders(f.mux, "PUT", path, body, headers), code)
	}
	put(root+"/pin/44444444444444444444444444444444", 0, "AAAAAAAA", 200)
	put(independent, 0, "BBBBBBBB", 409)
	put(independent+"?separateKey=1", 0, "BBBBBBBB", 200)
	put(independent, 1, "BBBBBBBB", 200)
	put(independent+"?separateKey=1", 2, "CCCCCCCC", 409)
	put(regular, 0, "BBBBBBBB", 409)
	put(regular, 0, "AAAAAAAA", 200)
	list := readResult[[]storage.PrivateCard](t, requestWithHeaders(f.mux, "GET", root, "", headers), 200)
	if len(list) != 3 || list[0].SeparateKey || !list[1].SeparateKey || list[1].Fingerprint != "BBBBBBBB" || list[2].SeparateKey {
		t.Fatalf("unexpected key selection: %+v", list)
	}
}

func TestDeletePrivateCardsChecksOwnerKindAndRevision(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const (
		root  = "/api/v1/cards"
		id    = "/44444444444444444444444444444444"
		note  = root + "/markdown" + id
		pin   = root + "/pin/55555555555555555555555555555555"
		other = "synthetic-private-card-delete-user"
	)
	testAccount(t, f, other)
	check := func(method, path, user, body string, code int) {
		t.Helper()
		expectStatus(t, requestAPI(f.mux, method, path, user, "", body), code)
	}
	check("PUT", note, testAPISessionToken, `{"rev":0,"blob":"note"}`, 200)
	check("PUT", note, testAPISessionToken, `{"rev":1,"blob":"updated note"}`, 200)
	check("DELETE", note, testAPISessionToken, `{"rev":1}`, 409)
	check("DELETE", note, testAPISessionToken, `{"rev":0}`, 400)
	check("DELETE", note, "unauthorized", `{"rev":2}`, 401)
	check("DELETE", note, other, `{"rev":2}`, 409)
	check("DELETE", root+"/pin"+id, testAPISessionToken, `{"rev":2}`, 409)
	check("DELETE", note, testAPISessionToken, `{"rev":2}`, 204)
	if doc := readResult[vaultDoc](t, requestAPI(f.mux, "GET", note, testAPISessionToken, "", ""), 200); doc != (vaultDoc{}) {
		t.Fatalf("deleted note is still readable: %+v", doc)
	}

	check("PUT", pin, testAPISessionToken, jsonBody(t, vaultDoc{Rev: 0, Blob: `{"dk":"AAAAAAAA","ct":"old"}`}), 200)
	check("PUT", pin, testAPISessionToken, jsonBody(t, vaultDoc{Rev: 1, Blob: `{"dk":"AAAAAAAA","ct":"current"}`}), 200)
	check("DELETE", pin, testAPISessionToken, `{"rev":1}`, 409)
	check("DELETE", pin, testAPISessionToken, `{"rev":2}`, 204)
	if cards := readResult[[]storage.PrivateCard](t, requestAPI(f.mux, "GET", root, testAPISessionToken, "", ""), 200); len(cards) != 0 {
		t.Fatalf("deleted cards are still listed: %+v", cards)
	}
	if doc := readResult[vaultDoc](t, requestAPI(f.mux, "GET", pin, testAPISessionToken, "", ""), 200); doc != (vaultDoc{}) {
		t.Fatalf("deleted vault is still readable: %+v", doc)
	}
	check("PUT", pin, testAPISessionToken, jsonBody(t, vaultDoc{Rev: 0, Blob: `{"dk":"AAAAAAAA","ct":"new"}`}), 409)
	check("PUT", pin, testAPISessionToken, jsonBody(t, vaultDoc{Rev: 1, Blob: `{"dk":"AAAAAAAA","ct":"stale"}`}), 409)
	check("DELETE", pin, testAPISessionToken, `{"rev":2}`, 409)
}

func TestVaultConditionalRead(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const other = "synthetic-other-vault-reader"
	testAccount(t, f, other)
	const root = "/api/v1/cards/"
	for _, path := range []string{root + "device/11111111111111111111111111111111", root + "pin/22222222222222222222222222222222"} {
		t.Run(path, func(t *testing.T) {
			request := func(method, query, body string) *httptest.ResponseRecorder {
				return requestAPI(f.mux, method, path+query, testAPISessionToken, "", body)
			}
			doc := vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"first"}`}
			expectStatus(t, request("PUT", "", jsonBody(t, doc)), 200)
			resp := readResult[map[string]any](t, request("GET", "?since=1", ""), 200)
			if len(resp) != 2 || resp["unchanged"] != true || resp["rev"] != float64(1) {
				t.Fatalf("unexpected confirmation: %v", resp)
			}
			if got := readResult[vaultDoc](t, requestAPI(f.mux, "GET", path+"?since=1", other, "", ""), 200); got != (vaultDoc{}) {
				t.Fatal("another account sees cached revision")
			}
			doc = vaultDoc{Rev: 1, Blob: `{"dk":"AAAAAAAA","ct":"second"}`}
			expectStatus(t, request("PUT", "", jsonBody(t, doc)), 200)
			doc.Rev++
			if got := readResult[vaultDoc](t, request("GET", "?since=1", ""), 200); got != doc {
				t.Fatal("missed update")
			}
			expectStatus(t, request("DELETE", "", `{"rev":2}`), 204)
			for _, query := range []string{"?since=2", "?since=3"} {
				got := readResult[map[string]any](t, request("GET", query, ""), 200)
				if got["rev"] != float64(0) || got["blob"] != "" {
					t.Fatalf("deleted card returned %v", got)
				}
			}
		})
	}
}

func TestPrivateCardsPageBinding(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const (
		root      = "/api/v1/cards"
		boundNote = root + "/markdown/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		homeNote  = root + "/markdown/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
		boundPin  = root + "/pin/cccccccccccccccccccccccccccccccc"
	)
	req := func(method, path, body string) *httptest.ResponseRecorder {
		return requestAPI(f.mux, method, path, testAPISessionToken, "", body)
	}
	expectStatus(t, req("PUT", "/api/v1/pages/travel", `{"title":"Travel","content":"body"}`), 200)
	expectStatus(t, req("PUT", "/api/v1/pages/random", `{"title":"Random","content":"body"}`), 200)
	expectStatus(t, req("PUT", boundNote+"?pageId=BAD%20ID", `{"rev":0,"blob":"nope"}`), 400)
	expectStatus(t, req("PUT", boundNote+"?pageId=missing-page", `{"rev":0,"blob":"nope"}`), 400)
	expectStatus(t, req("PUT", boundNote+"?pageId=travel", `{"rev":0,"blob":"travel note"}`), 200)
	expectStatus(t, req("PUT", homeNote, `{"rev":0,"blob":"home note"}`), 200)
	expectStatus(t, req("PUT", boundPin+"?pageId=random&pinRev=0", jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"fixture"}`})), 200)
	// Updating a card keeps its original page binding.
	expectStatus(t, req("PUT", boundNote+"?pageId=other", `{"rev":1,"blob":"travel note v2"}`), 200)

	cards := readResult[[]storage.PrivateCard](t, req("GET", root, ""), 200)
	if len(cards) != 3 {
		t.Fatalf("got %d cards, want 3: %+v", len(cards), cards)
	}
	if cards[0].PageID != "travel" || cards[1].PageID != "" || cards[2].PageID != "random" {
		t.Fatalf("unexpected page bindings: %+v", cards)
	}

	// Deleting a page clears page_id on its cards so reusing the ID won't resurrect them.
	expectStatus(t, req("DELETE", "/api/v1/pages/travel", ""), 200)
	cards = readResult[[]storage.PrivateCard](t, req("GET", root, ""), 200)
	if cards[0].PageID != "" || cards[2].PageID != "random" {
		t.Fatalf("expected travel card unbound after page deletion, got %+v", cards)
	}
}
