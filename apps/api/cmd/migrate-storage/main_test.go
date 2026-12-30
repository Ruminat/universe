package main

import (
	"os"
	"path/filepath"
	"testing"
	"universe-api/internal/storage"
)

func TestVerifyContentIndexChecksWithoutMigrating(t *testing.T) {
	file := filepath.Join(t.TempDir(), "universe.sqlite")
	if err := migrate(storage.UniverseSchema, file, false, true); err == nil {
		t.Fatal("accepted absent database")
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("verification created a database")
	}
	if err := migrate(storage.UniverseSchema, file, false, false); err != nil {
		t.Fatal(err)
	}
	if err := migrate(storage.UniverseSchema, file, false, true); err != nil {
		t.Fatal(err)
	}
	db, err := storage.OpenSQLite(file)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	}()
	if _, err := db.ExecContext(t.Context(), `INSERT INTO content_items SELECT id,'document','d',0,'{}',1 FROM users`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), "UPDATE content_kind_summary SET card_count=0"); err != nil {
		t.Fatal(err)
	}
	for _, checkOnly := range []bool{true, false} {
		if err := migrate(storage.UniverseSchema, file, false, checkOnly); err == nil {
			t.Fatal("accepted a corrupt materialized count")
		}
	}
	var count int
	if err := db.QueryRowContext(t.Context(), "SELECT card_count FROM content_kind_summary").Scan(&count); err != nil || count != 0 {
		t.Fatalf("audit changed data: %d, %v", count, err)
	}
}
