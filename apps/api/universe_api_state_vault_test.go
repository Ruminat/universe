package main

import (
	"sync"
	"testing"
	"universe-api/internal/storage"
)

func TestUniverseAPIStateConcurrentQueueAndCard(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	path := "/api/v1/state"
	body := `{"revision":0,"values":{"fold.synthetic":true}}`
	var wg sync.WaitGroup
	statuses := make(chan int, 2)
	for _, key := range []string{"first-device", "second-device"} {
		wg.Go(func() { statuses <- requestAPI(f.mux, "PATCH", path, testAPISessionToken, key, body).Code })
	}
	wg.Wait()
	first, second := <-statuses, <-statuses
	if first+second != 200+409 {
		t.Fatalf("concurrent CAS: got statuses %d and %d", first, second)
	}
	initial := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	if !initial.Values["fold.synthetic"] {
		t.Fatal("written state missing")
	}
	legacy := readResult[map[string]bool](t, requestAPI(f.mux, "PATCH", "/api/state", testAPISessionToken, "",
		`{"fold.legacy":true,"fold.synthetic":false}`), 200)
	if !legacy["fold.legacy"] || legacy["fold.synthetic"] {
		t.Fatal("legacy merge no longer works")
	}
	expectStatus(t, requestAPI(f.mux, "PATCH", path, testAPISessionToken, "null-value", `{"revision":0,"values":{"fold.synthetic":null}}`), 400)
	conflict := readResult[map[string]any](t, requestAPI(f.mux, "PATCH", path, testAPISessionToken, "offline-client", body), 409)
	if conflict["revision"] == nil {
		t.Fatal("revision conflict did not expose current version")
	}
	current := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	rebased := jsonBody(t, map[string]any{"revision": current.Revision, "values": map[string]bool{"fold.synthetic": true}})
	expectStatus(t, requestAPI(f.mux, "PATCH", path, testAPISessionToken, "offline-rebased", rebased), 200)
	merged := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	if !merged.Values["fold.legacy"] || !merged.Values["fold.synthetic"] {
		t.Fatal("rebased offline patch lost unrelated state")
	}
	history := readResult[struct{ Items []storage.HistoryEntry }](t, requestAPI(f.mux, "GET", path+"/fold.synthetic/history", testAPISessionToken, "", ""), 200)
	if len(history.Items) != 3 {
		t.Fatal("state history contains duplicate or missing changes")
	}
	target := jsonBody(t, map[string]int64{"revision": history.Items[0].Revision, "targetRevision": history.Items[1].Revision})
	expectStatus(t, requestAPI(f.mux, "POST", path+"/fold.synthetic/rollback", testAPISessionToken, "state-rollback", target), 200)
	rolled := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	if rolled.Values["fold.synthetic"] || !rolled.Values["fold.legacy"] {
		t.Fatal("state rollback touched the wrong value")
	}

	expectStatus(t, requestAPI(f.mux, "GET", "/api/auth", testAPISessionToken, "", ""), 204)
	doc := readResult[vaultDoc](t, requestAPI(f.mux, "GET", testPinCardPath, testAPISessionToken, "", ""), 200)
	if doc.Rev != 0 || doc.Blob != "" {
		t.Fatal("unexpected initial Vault")
	}
	expectStatus(t, requestAPI(f.mux, "PUT", testPinCardPath, testAPISessionToken, "", jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"synthetic-ciphertext"}`})), 200)
	conflictDoc := readResult[vaultDoc](t, requestAPI(f.mux, "PUT", testPinCardPath, testAPISessionToken, "", jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"stale-ciphertext"}`})), 409)
	if conflictDoc.Rev != 1 || conflictDoc.Blob != `{"dk":"AAAAAAAA","ct":"synthetic-ciphertext"}` {
		t.Fatal("card conflict no longer returns the current encrypted blob")
	}
	expectStatus(t, requestAPI(f.mux, "POST", "/api/login/logout", testAPISessionToken, "", `{}`), 200)
	expectStatus(t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", testPinCardPath, testAPISessionToken, "", ""), 401)
}

func TestStateIsScopedToSessionAccount(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-state-writer"
	testAccount(t, f, otherToken)
	const path = "/api/v1/state"
	const legacy = "/api/state"
	ownerRev := readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", path, testAPISessionToken, "state-edit",
		`{"revision":0,"values":{"fold.shared":true,"fold.owner-only":true}}`), 200)["revision"]
	empty := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, otherToken, "", ""), 200)
	if empty.Revision != 0 || len(empty.Values) != 0 {
		t.Fatal("empty state included another account's revision or values")
	}
	otherRev := readResult[map[string]int64](t, requestAPI(f.mux, "PATCH", path, otherToken, "state-edit",
		`{"revision":0,"values":{"fold.shared":false}}`), 200)["revision"]
	other := readResult[map[string]bool](t, requestAPI(f.mux, "PATCH", legacy, otherToken, "", `{"fold.shared":true}`), 200)
	if len(other) != 1 || !other["fold.shared"] {
		t.Fatal("compatibility route read or edited the wrong state")
	}
	history := readResult[struct{ Items []storage.HistoryEntry }](t,
		requestAPI(f.mux, "GET", path+"/fold.shared/history", otherToken, "", ""), 200).Items
	if len(history) != 2 || history[1].Revision != otherRev {
		t.Fatal("history included a different account's state")
	}
	rollback := func(target int64) string {
		return jsonBody(t, map[string]int64{"revision": history[0].Revision, "targetRevision": target})
	}
	expectStatus(t, requestAPI(f.mux, "POST", path+"/fold.shared/rollback", otherToken, "rollback", rollback(ownerRev)), 404)
	expectStatus(t, requestAPI(f.mux, "POST", path+"/fold.shared/rollback", otherToken, "rollback", rollback(otherRev)), 200)
	other = readResult[map[string]bool](t, requestAPI(f.mux, "GET", legacy, otherToken, "", ""), 200)
	owner := readResult[storage.StateSnapshot](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	if len(other) != 1 || other["fold.shared"] || owner.Revision != ownerRev || len(owner.Values) != 2 || !owner.Values["fold.shared"] {
		t.Fatal("rollback failed to isolate values and revisions by account")
	}
}

func TestPrivateCardIsScopedToSessionAccount(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const otherToken = "synthetic-vault-writer"
	otherID := testAccount(t, f, otherToken)
	const path = testPinCardPath
	write := func(token string, rev int64, blob string) {
		t.Helper()
		input := jsonBody(t, vaultDoc{Rev: rev, Blob: `{"dk":"AAAAAAAA","ct":"` + blob + `"}`})
		if result := readResult[map[string]int64](t, requestAPI(f.mux, "PUT", path, token, "", input), 200); result["rev"] != rev+1 {
			t.Fatal("Vault did not advance by one revision")
		}
	}
	write(testAPISessionToken, 0, "synthetic-owner-1")
	empty := readResult[vaultDoc](t, requestAPI(f.mux, "GET", path, otherToken, "", ""), 200)
	if empty.Rev != 0 || empty.Blob != "" {
		t.Fatal("empty Vault returned another user's data")
	}
	write(otherToken, 0, "synthetic-other")
	write(testAPISessionToken, 1, "synthetic-owner-2")
	write(testAPISessionToken, 2, "synthetic-owner-3")
	conflict := readResult[vaultDoc](t, requestAPI(f.mux, "PUT", path, otherToken, "", jsonBody(t, vaultDoc{Blob: `{"dk":"AAAAAAAA","ct":"synthetic-stale"}`})), 409)
	if conflict.Rev != 1 || conflict.Blob != `{"dk":"AAAAAAAA","ct":"synthetic-other"}` {
		t.Fatal("Vault conflict returned the wrong account's current version")
	}
	owner := readResult[vaultDoc](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 200)
	if owner.Rev != 3 || owner.Blob != `{"dk":"AAAAAAAA","ct":"synthetic-owner-3"}` {
		t.Fatal("Vault returned the wrong owner's data")
	}
	var otherVersions, ownerVersions int
	err := f.db.QueryRowContext(t.Context(), `SELECT count(*) FILTER (WHERE user_id = ? AND revision = 1),
		count(*) FILTER (WHERE user_id = ? AND revision = 3 AND previous IS NOT NULL) FROM private_cards`, otherID, f.sessions.ownerID).
		Scan(&otherVersions, &ownerVersions)
	if err != nil || otherVersions != 1 || ownerVersions != 1 {
		t.Fatalf("Vault version retention touched another account: %v", err)
	}
}
