package main

import (
	"context"
	"database/sql"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func TestReleaseHealthAcknowledgesOnlyApprovedCandidate(t *testing.T) {
	if !storage.PhrasebookEnabled {
		t.Skip("the preparation binary cannot be reused")
	}
	previousRelease, previousMarker := releaseRevision, backendReuseMarker
	t.Cleanup(func() { releaseRevision, backendReuseMarker = previousRelease, previousMarker })
	releaseRevision = strings.Repeat("a", 40)
	candidate := strings.Repeat("b", 40)
	backendReuseMarker = filepath.Join(t.TempDir(), "reused-backend")
	check := func(requested, expected string) {
		t.Helper()
		response := httptest.NewRecorder()
		releaseHealth(response, httptest.NewRequest("GET", "/api/health?candidate="+requested, nil))
		if got := response.Header().Get("X-Universe-Ready-Candidate"); got != expected {
			t.Fatalf("candidate %q: got approval %q, want %q", requested, got, expected)
		}
	}
	check(candidate, "")
	if err := os.WriteFile(backendReuseMarker, []byte(candidate+" "+strings.Repeat("c", 40)+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	check(candidate, "")
	if err := os.WriteFile(backendReuseMarker, []byte(candidate+" "+releaseRevision+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	check(strings.Repeat("d", 40), "")
	check("", "")
	check(candidate, candidate)
}

// The release rehearsal runs this test in two separate compiled binaries over
// the same synthetic DB, including serving requests after a binary rollback.
func TestPhrasebookReleaseStage(t *testing.T) {
	stage := os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_STAGE")
	if stage == "" {
		t.Skip("run scripts/rehearse-phrasebook.sh")
	}
	dir := os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_DIR")
	if err := checkReleaseMigration(true, releaseRevision, schema010RollbackRevision); err != nil {
		t.Fatal(err)
	}

	db := openPhrasebookRehearsal(t, dir)
	defer func() {
		if err := db.Close(); err != nil {
			t.Errorf("close rehearsal database failed (%T)", err)
		}
	}()
	ctx := t.Context()
	start := time.Now()
	migrationContext, cancel := context.WithTimeout(ctx, 15*time.Second)
	err := storage.Migrate(migrationContext, db, storage.UniverseSchema)
	cancel()
	t.Logf("%s migration took %s", stage, time.Since(start).Round(time.Millisecond))
	if err != nil {
		if os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_TURSO") == "1" {
			t.Fatalf("Turso rehearsal migration failed (%T, deadline=%t)", err, migrationContext.Err() == context.DeadlineExceeded)
		}
		t.Fatal(err)
	}
	f := newUniverseFixture(t, storage.NewUniverse(db), db)
	const book = "/api/v1/content/phrasebook/phrasebook"
	const trip = "/api/v1/content/trip/rehearsal"
	get := func(path string, status int) contentRecord {
		return readResult[contentRecord](t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), status)
	}
	write := func(path, key, fields string, rev int64) int64 {
		return readResult[struct{ Revision int64 }](t, requestAPI(f.mux, "PATCH", path, testAPISessionToken, key, fmt.Sprintf(`{"revision":%d,"fields":%s}`, rev, fields)), 200).Revision
	}
	var schema int
	if err := db.QueryRow("SELECT max(version) FROM schema_migrations").Scan(&schema); err != nil {
		t.Fatal(err)
	}
	switch stage {
	case "prepare":
		if schema != 9 || storage.PhrasebookEnabled {
			t.Fatal("preparation applied migration 010")
		}
		write(trip, "trip", `{"title":"Sample","from":"2042-01-01","to":null,"summary":"synthetic"}`, 0)
		if _, err := db.Exec("UPDATE sqlite_sequence SET seq=400 WHERE name='change_log'"); err != nil {
			t.Fatal(err)
		}
		health := httptest.NewRecorder()
		releaseHealth(health, httptest.NewRequest("GET", "/api/health", nil))
		var headers strings.Builder
		if err := health.Header().Write(&headers); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "prepare.headers"), []byte(headers.String()), 0o600); err != nil {
			t.Fatal(err)
		}

	case "upgrade":
		if schema != 10 || !storage.PhrasebookEnabled {
			t.Fatal("feature missing")
		}
		get(trip, 200)
		rev := write(book, "book", `{"baseLanguageTag":"ru","languages":[{"id":"tr","label":"Sample","tag":"tr","direction":"ltr"}]}`, 0)
		if rev <= 400 {
			t.Fatal("lost AUTOINCREMENT high-water mark")
		}
		expectStatus(t, requestAPI(f.mux, "PATCH", "/api/v1/preferences/phrasebook-language", testAPISessionToken, "select", `{"revision":0,"languageId":"tr"}`), 200)
	case "rollback":
		if schema != 10 || storage.PhrasebookEnabled {
			t.Fatal("wrong rollback binary")
		}
		expectStatus(t, requestAPI(f.mux, "GET", book, testAPISessionToken, "", ""), 400)
		summary := readResult[struct {
			Kinds        map[string]any
			Capabilities map[string]bool
		}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", testAPISessionToken, "", ""), 200)
		if summary.Kinds["phrasebook"] != nil || summary.Capabilities["phrasebook"] {
			t.Fatal("prepared reader exposed phrasebook")
		}
		search := readResult[struct {
			Items      []contentRecord
			NextCursor string
		}](t, requestAPI(f.mux, "POST", "/api/v1/search", testAPISessionToken, "", `{"q":"Sample","limit":1}`), 200)
		if len(search.Items) != 1 || search.Items[0].Kind != storage.Trip || search.NextCursor != "" {
			t.Fatal("rollback search exposed unknown kind or emitted a false cursor")
		}
		write(trip, "after-rollback", `{"title":"Edited"}`, get(trip, 200).Revision)
	case "restore":
		if !storage.PhrasebookEnabled || schema != 10 {
			t.Fatal("wrong re-release")
		}
		get(book, 200)
		if get(trip, 200).Revision <= get(book, 200).Revision {
			t.Fatal("lost trip edit")
		}
		pref := readResult[storage.PhrasebookPreference](t, requestAPI(f.mux, "GET", "/api/v1/preferences/phrasebook-language", testAPISessionToken, "", ""), 200)
		if pref.LanguageID == nil || *pref.LanguageID != "tr" || pref.Revision != 1 {
			t.Fatal("lost language selection")
		}
	default:
		t.Fatal("unknown rehearsal stage")
	}
	if err := storage.VerifyContentIndex(ctx, db); err != nil {
		t.Fatal(err)
	}
	var violations int
	if err := db.QueryRow("SELECT count(*) FROM pragma_foreign_key_check").Scan(&violations); err != nil || violations != 0 {
		t.Fatal("foreign key violation", err)
	}
}

func openPhrasebookRehearsal(t *testing.T, dir string) *sql.DB {
	t.Helper()
	if os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_TURSO") != "1" {
		db, err := storage.OpenSQLite(filepath.Join(dir, "universe.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		return db
	}
	endpoint := os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_DATABASE_URL")
	target, err := url.Parse(endpoint)
	if err != nil || !strings.HasPrefix(target.Hostname(), "universe-phrasebook-rehearsal-") ||
		!strings.HasSuffix(target.Hostname(), ".turso.io") {
		t.Fatal("use a dedicated Turso phrasebook rehearsal database")
	}
	db, err := storage.OpenTurso(endpoint, os.Getenv("UNIVERSE_PHRASEBOOK_REHEARSAL_AUTH_TOKEN"))
	if err != nil {
		t.Fatal("invalid Turso phrasebook rehearsal configuration")
	}
	return db
}

func TestProductionSchema010RollbackTarget(t *testing.T) {
	rev := strings.Repeat("f", 40)
	for _, tc := range []struct {
		remote             bool
		revision, rollback string
		valid              bool
	}{
		{true, rev, "", !storage.PhrasebookEnabled},
		{true, rev, rev, !storage.PhrasebookEnabled},
		{true, rev, "malformed", !storage.PhrasebookEnabled},
		{true, rev, strings.Repeat("e", 40), true},
		{true, "", "", true},
		{false, rev, "", true},
	} {
		err := checkReleaseMigration(tc.remote, tc.revision, tc.rollback)
		if (err == nil) != tc.valid {
			t.Fatalf("release migration guard: remote=%v revision=%q rollback=%q: %v", tc.remote, tc.revision, tc.rollback, err)
		}
	}
}
