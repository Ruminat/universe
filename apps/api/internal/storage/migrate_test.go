package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

func localDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := OpenSQLite(filepath.Join(t.TempDir(), "test.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	closeTestDB(t, db)
	return db
}

func closeTestDB(t *testing.T, db *sql.DB) {
	t.Helper()
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("close test database failed (%T)", err)
		}
	})
}

type schemaTemplate struct {
	once sync.Once
	data []byte
	err  error
}

var schemaTemplates = map[Schema]*schemaTemplate{
	UniverseSchema: {},
	MCPSchema:      {},
}

func migratedTemplateBytes(schema Schema) ([]byte, error) {
	tmpl, ok := schemaTemplates[schema]
	if !ok {
		return nil, fmt.Errorf("unknown schema %q", schema)
	}
	tmpl.once.Do(func() {
		dir, err := os.MkdirTemp("", "universe-schema-template-*")
		if err != nil {
			tmpl.err = err
			return
		}
		defer func() {
			tmpl.err = errors.Join(tmpl.err, os.RemoveAll(dir))
		}()
		path := filepath.Join(dir, "template.sqlite")
		db, err := OpenSQLite(path)
		if err != nil {
			tmpl.err = err
			return
		}
		if err := Migrate(context.Background(), db, schema); err != nil {
			tmpl.err = errors.Join(err, db.Close())
			return
		}
		if err := db.Close(); err != nil {
			tmpl.err = err
			return
		}
		tmpl.data, tmpl.err = os.ReadFile(path)
	})
	return tmpl.data, tmpl.err
}

func schemaDB(t *testing.T, schema Schema) *sql.DB {
	t.Helper()
	data, err := migratedTemplateBytes(schema)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "test.sqlite")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	db, err := OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	closeTestDB(t, db)
	return db
}

func tableCount(t *testing.T, db *sql.DB, query string, want int) {
	t.Helper()
	var count int
	if err := db.QueryRowContext(t.Context(), query).Scan(&count); err != nil || count != want {
		t.Fatalf("got count %d, want %d: %v", count, want, err)
	}
}

func migrate(ctx context.Context, db *sql.DB, schema Schema, source fs.FS) error {
	return transact(ctx, db, func(tx *sql.Tx) error { return migrateSchema(ctx, tx, schema, source) })
}

func TestContentIndexSurvivesRollbackToSchemaNine(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	former := fstest.MapFS{}
	for version := 1; version <= 9; version++ {
		name := fmt.Sprintf("migrations/universe/%03d.sql", version)
		data, err := migrations.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		former[name] = &fstest.MapFile{Data: data}
	}
	if err := migrate(ctx, db, UniverseSchema, former); err != nil {
		t.Fatal(err)
	}
	if err := transact(ctx, db, func(tx *sql.Tx) error {
		return migrateDirectory(ctx, tx, migrations, "migrations/content_index", "content_index_migrations")
	}); err != nil {
		t.Fatal(err)
	}
	const insert = "INSERT INTO content_items SELECT id, 'document', 'sample', 0, '{}', 1 FROM users"
	if _, err := db.ExecContext(ctx, insert); err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, db, UniverseSchema, former); err != nil {
		t.Fatalf("previous binary refused database: %v", err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE content_items SET body = '{\"marker\":true}', sort_order = 1, revision = 2 WHERE id = 'sample'"); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM content_card_index JOIN content_items USING(user_id, kind, id, sort_order) WHERE json_extract(body, '$.marker') AND revision=2 AND sort_order=1", 1)
	if _, err := db.ExecContext(ctx, "UPDATE content_index_migrations SET checksum = 'unknown'"); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, UniverseSchema); err == nil {
		t.Fatal("accepted an unknown index migration")
	}
}

func TestNewerIndexRequiresExplicitCompatibility(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	var current int
	if err := db.QueryRowContext(ctx, "SELECT max(version) FROM content_index_migrations").Scan(&current); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO content_index_migrations VALUES (?, 'future')", current+1); err != nil {
		t.Fatal(err)
	}
	check := func(allowed bool) {
		t.Helper()
		if err := Migrate(ctx, db, UniverseSchema); (err == nil) != allowed {
			t.Fatalf("expected compatible=%v, got %v", allowed, err)
		}
	}
	check(false)
	if _, err := db.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS content_index_compatibility (version INTEGER PRIMARY KEY, minimum_version INTEGER NOT NULL, checksum TEXT NOT NULL)"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		minimum  int
		checksum string
		allowed  bool
	}{{current + 1, "future", false}, {current, "mismatch", false}, {current, "future", true}} {
		if _, err := db.ExecContext(ctx, "INSERT OR REPLACE INTO content_index_compatibility VALUES (?, ?, ?)", current+1, tc.minimum, tc.checksum); err != nil {
			t.Fatal(err)
		}
		check(tc.allowed)
	}
}

func coreVersionForBuild() int {
	if PhrasebookEnabled {
		return 10
	}
	return 9
}

func TestMigrateSchemas(t *testing.T) {
	t.Parallel()
	for _, schema := range []Schema{UniverseSchema, MCPSchema} {
		t.Run(string(schema), func(t *testing.T) {
			db := schemaDB(t, schema)
			latest := 4
			if schema == UniverseSchema {
				latest = coreVersionForBuild()
			}
			if err := Migrate(t.Context(), db, schema); err != nil {
				t.Fatalf("repeat migration: %v", err)
			}
			tableCount(t, db, "SELECT count(*) FROM schema_migrations", latest)
			other := UniverseSchema
			if schema == UniverseSchema {
				other = MCPSchema
			}
			if err := Migrate(t.Context(), db, other); err == nil {
				t.Fatal("accepted the other schema")
			}
			if _, err := db.ExecContext(t.Context(), "UPDATE schema_migrations SET checksum = 'tampered' WHERE version = 1"); err != nil {
				t.Fatal(err)
			}
			if err := Migrate(t.Context(), db, schema); err == nil {
				t.Fatal("accepted a changed migration")
			}
		})
	}
}

func TestVaultRetirementRequiresEmptyLegacyTable(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	if err := migrate(ctx, db, UniverseSchema, migrations); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO vault_versions(user_id, revision, envelope)
		SELECT id, 1, CAST(X'55564C5431' || zeroblob(28) AS BLOB) FROM users WHERE legacy_owner=1`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, UniverseSchema); err == nil {
		t.Fatal("retirement accepted an unconverted vault")
	}
	tableCount(t, db, "SELECT count(*) FROM vault_versions", 1)
	tableCount(t, db, "SELECT count(*) FROM sqlite_schema WHERE name='legacy_vault_retirement_migrations'", 0)
	if _, err := db.ExecContext(ctx, "DELETE FROM vault_versions"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := Migrate(ctx, db, UniverseSchema); err != nil {
			t.Fatal(err)
		}
	}
	tableCount(t, db, "SELECT count(*) FROM sqlite_schema WHERE name='vault_versions'", 0)
	tableCount(t, db, "SELECT count(*) FROM legacy_vault_retirement_migrations", 1)
}

func TestDatabaseReadiness(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	check := func(schema Schema, want int) {
		t.Helper()
		response := httptest.NewRecorder()
		ReadinessHandler(db, schema).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/internal/ready", nil))
		if response.Code != want || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("readiness returned %d, want %d", response.Code, want)
		}
	}
	check(UniverseSchema, http.StatusNoContent)
	check(MCPSchema, http.StatusServiceUnavailable)
	if _, err := db.ExecContext(t.Context(), "DROP TABLE content_kind_summary"); err != nil {
		t.Fatal(err)
	}
	check(UniverseSchema, http.StatusServiceUnavailable)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	check(UniverseSchema, http.StatusServiceUnavailable)
}

func TestMigrationRollback(t *testing.T) {
	t.Parallel()
	db := localDB(t)
	source := fstest.MapFS{
		"migrations/universe/001.sql": {Data: []byte("CREATE TABLE probe (id INTEGER);")},
		"migrations/universe/002.sql": {Data: []byte("INSERT INTO probe VALUES (1);\nINSERT INTO missing VALUES (1);")},
	}
	if err := migrate(t.Context(), db, UniverseSchema, source); err == nil {
		t.Fatal("expected migration failure")
	}
	tableCount(t, db, "SELECT count(*) FROM sqlite_master WHERE type = 'table'", 0)
	if err := Migrate(t.Context(), db, UniverseSchema); err != nil {
		t.Fatalf("migration after failure: %v", err)
	}
}

func TestConcurrentMigrate(t *testing.T) {
	t.Parallel()
	db := localDB(t)
	result := make(chan error, 2)
	for i := 0; i < cap(result); i++ {
		go func() { result <- Migrate(t.Context(), db, UniverseSchema) }()
	}
	for i := 0; i < cap(result); i++ {
		if err := <-result; err != nil {
			t.Fatal(err)
		}
	}
	tableCount(t, db, "SELECT count(*) FROM schema_migrations", coreVersionForBuild())
}

func TestMigrationRetriesSQLiteWriteLock(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "locked.sqlite")
	writer, err := OpenSQLite(file)
	if err != nil {
		t.Fatal(err)
	}
	closeTestDB(t, writer)
	migrator, err := OpenSQLite(file)
	if err != nil {
		t.Fatal(err)
	}
	closeTestDB(t, migrator)
	migrator.SetMaxOpenConns(1)
	if _, err := migrator.ExecContext(ctx, "PRAGMA busy_timeout=40"); err != nil {
		t.Fatal(err)
	}
	tx, err := writer.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.ExecContext(ctx, "CREATE TABLE lock_probe (id INTEGER)"); err != nil {
		t.Fatal(errors.Join(err, tx.Rollback()))
	}
	result := make(chan error, 1)
	go func() { result <- Migrate(ctx, migrator, UniverseSchema) }()
	select {
	case err := <-result:
		t.Fatalf("migration returned before the SQLite write lock was released: %v", errors.Join(err, tx.Rollback()))
	case <-time.After(60 * time.Millisecond):
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	tableCount(t, migrator, "SELECT count(*) FROM schema_migrations", coreVersionForBuild())
}

func TestCancelledMigration(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	db := localDB(t)
	if err := Migrate(ctx, db, UniverseSchema); err == nil {
		t.Fatal("expected cancellation")
	}
	tableCount(t, db, "SELECT count(*) FROM sqlite_master WHERE type = 'table'", 0)
}

func TestMCPUpgradePreservesLegacyReplay(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	former := make(fstest.MapFS)
	for _, name := range []string{"001.sql", "002.sql", "003.sql"} {
		path := "migrations/mcp/" + name
		data, err := migrations.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		former[path] = &fstest.MapFile{Data: data}
	}
	if err := migrate(ctx, db, MCPSchema, former); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		"INSERT INTO grants VALUES ('legacy-agent', 'write:document', 1, NULL)",
		"INSERT INTO operations VALUES ('legacy-op', 'legacy-agent', 'write:document', 'same-key', zeroblob(32), 'succeeded', 1, 42)",
		"INSERT INTO operation_steps VALUES ('legacy-op', 0, 'legacy-step', 'succeeded', NULL, 1)",
		"INSERT INTO audit_log VALUES (1, 'legacy-op', 'legacy-agent', 'write:document', 'succeeded', 1)",
	} {
		if _, err := db.ExecContext(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	if err := Migrate(ctx, db, MCPSchema); err != nil {
		t.Fatal(err)
	}
	store := NewMCP(db)
	id, err := store.ReserveOperation(ctx, Operation{ID: "retry", PrincipalID: "legacy-agent", Scope: "write:document", IdempotencyKey: "same-key"})
	if err != nil || id != "legacy-op" {
		t.Fatalf("legacy reservation changed: %v", err)
	}
	revision, err := store.OperationRevision(ctx, "", id)
	if err != nil || revision != 42 {
		t.Fatalf("legacy result changed: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM operation_steps WHERE operation_id = 'legacy-op'", 1)
	tableCount(t, db, "SELECT count(*) FROM audit_log WHERE user_id = '' AND operation_id = 'legacy-op'", 1)
}

func TestUniverseUpgradePreservesVerifiedBaseline(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	former := make(fstest.MapFS)
	for _, name := range []string{"001.sql", "002.sql", "003.sql", "004.sql"} {
		path := "migrations/universe/" + name
		bytes, err := migrations.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		former[path] = &fstest.MapFile{Data: bytes}
	}
	if err := migrate(ctx, db, UniverseSchema, former); err != nil {
		t.Fatal(err)
	}
	const body = `{"label":"Synthetic legacy document"}`
	const oldAgent = "synthetic-legacy-agent"
	agentHash := sha256.Sum256([]byte(oldAgent))
	expiry := time.Unix(2000000000, 123456789).UTC()
	hash := syntheticSessionHash()
	binaryHash, err := hex.DecodeString(hash)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := ImportSnapshot{
		static: importStatic{
			Content: []Content{{Kind: Document, ID: "legacy", Body: []byte(body)}},
			Aliases: []documentAlias{{Key: "legacy.pdf", ID: "legacy"}},
			Sources: []inputSource{{Path: "inline/legacy.astro", Data: []byte("<p>Synthetic archive</p>")}},
		},
		state: map[string]bool{"fold.legacy": true},
		auth:  AuthState{Sessions: map[string]time.Time{hash: expiry}, Sends: []time.Time{}},
	}
	for _, statement := range []struct {
		query string
		args  []any
	}{
		{"INSERT INTO content_items VALUES ('document', 'legacy', 0, ?, 1)", []any{body}},
		{"INSERT INTO document_aliases(legacy_key, document_id) VALUES ('legacy.pdf', 'legacy')", nil},
		{
			"INSERT INTO auth_sessions(token_hash, expires_at, expires_nanos) VALUES (?, ?, ?)",
			[]any{binaryHash, expiry.Unix(), expiry.Nanosecond()},
		},
		{"INSERT INTO change_log VALUES (1, 'document', 'legacy', 'put', 123)", nil},
		{"INSERT INTO change_log VALUES (2, 'state', 'fold.legacy', 'put', 123), (3, 'vault', 'singleton', 'put', 123)", nil},
		{"INSERT INTO state_keys VALUES ('fold.legacy', 1, 2)", nil},
		{"INSERT INTO import_sources VALUES (?, ?)", []any{snapshot.static.Sources[0].Path, snapshot.static.Sources[0].Data}},
		{
			"INSERT INTO api_mutations(revision, actor, before_value, after_value) VALUES (1, 'user', 'null', ?)",
			[]any{`{"sortOrder":0,"body":` + body + `}`},
		},
		{"INSERT INTO api_requests VALUES ('user', 'legacy-request', 'legacy-fingerprint', 1)", nil},
		{
			"INSERT INTO api_agents VALUES ('legacy-grant', ?, '[\"read:document\"]', ?, NULL, 'old-key', 'old-fingerprint')",
			[]any{agentHash[:], time.Now().Add(time.Hour).Unix()},
		},
		{"INSERT INTO api_agent_audit VALUES (1, 'legacy-grant', 'grant', 123)", nil},
		{"INSERT INTO import_receipt VALUES (1, ?, ?, 3)", []any{digestJSON(snapshot.static), snapshot.Fingerprint()}},
	} {
		if _, err := db.ExecContext(ctx, statement.query, statement.args...); err != nil {
			t.Fatal(err)
		}
	}
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	verified, err := VerifyImport(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if verified.Fingerprint() != snapshot.Fingerprint() {
		t.Fatal("API migration changed verified baseline fingerprint")
	}
	store := NewUniverse(db)
	if id, err := store.SessionUserID(ctx, hash, expiry.Add(-time.Nanosecond)); err != nil || id != "" {
		t.Fatal("legacy session was active before binding the owner")
	}
	ownerID, err := store.BindLegacyOwner(ctx, "owner@example.test")
	if err != nil {
		t.Fatal(err)
	}
	summary, err := store.ContentSummary(ctx, ownerID)
	if document := summary[Document]; err != nil || document.Count != 1 || document.CardCount != 1 || document.LastUpdated != 123 ||
		len(document.Items) != 1 || document.Items[0].ID != "legacy" || document.Items[0].Version == "" {
		t.Fatalf("migration did not index pre-existing content: %+v (%v)", summary, err)
	}
	if id, err := store.SessionUserID(ctx, hash, expiry.Add(-time.Nanosecond)); err != nil || id != ownerID {
		t.Fatal("legacy session was not bound to the owner")
	}
	if id, err := store.SessionUserID(ctx, hash, expiry); err != nil || id != "" {
		t.Fatal("legacy session expiry changed")
	}
	if _, err := store.BindLegacyOwner(ctx, "different@example.test"); err == nil {
		t.Fatal("changed the configured owner")
	}
	legacy, err := store.AuthenticateAgent(ctx, oldAgent, "api")
	if err != nil || legacy.UserID != ownerID || legacy.ID != "legacy-grant" {
		t.Fatalf("legacy agent was not assigned to the owner: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM api_agent_audit WHERE agent_id = 'legacy-grant'", 1)
	history, err := store.History(ctx, ownerID, "document", "legacy", 0, 1)
	if err != nil || len(history) != 1 || history[0].Revision != 1 || history[0].Actor != "user" {
		t.Fatalf("legacy history failed after upgrading: %v", err)
	}
	replayed, err := store.ChangeContent(ctx, Request{UserID: ownerID, Actor: "user", Key: "legacy-request", Fingerprint: "legacy-fingerprint"},
		Document, "legacy", 0, nil, nil)
	if err != nil || replayed != 1 {
		t.Fatalf("legacy replay failed after upgrading: %v", err)
	}
}
