package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"universe-api/internal/storage"
)

type sqliteTemplate struct {
	once sync.Once
	data []byte
	err  error
}

var sqliteTemplates = map[storage.Schema]*sqliteTemplate{
	storage.UniverseSchema: {},
	storage.MCPSchema:      {},
}

func sqliteTemplateBytes(schema storage.Schema) ([]byte, error) {
	tmpl, ok := sqliteTemplates[schema]
	if !ok {
		return nil, fmt.Errorf("unknown schema %q", schema)
	}
	tmpl.once.Do(func() {
		dir, err := os.MkdirTemp("", "universe-api-template-*")
		if err != nil {
			tmpl.err = err
			return
		}
		defer func() {
			tmpl.err = errors.Join(tmpl.err, os.RemoveAll(dir))
		}()
		path := filepath.Join(dir, "template.sqlite")
		db, err := storage.OpenSQLite(path)
		if err != nil {
			tmpl.err = err
			return
		}
		if err := storage.Migrate(context.Background(), db, schema); err != nil {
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

func seedSQLiteTemplate(t *testing.T, path string, schema storage.Schema) {
	t.Helper()
	data, err := sqliteTemplateBytes(schema)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func openTemplateSQLite(t *testing.T, path string, schema storage.Schema) *sql.DB {
	t.Helper()
	seedSQLiteTemplate(t, path, schema)
	db, err := storage.OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return db
}
