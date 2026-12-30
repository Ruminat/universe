package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"os"
	"testing"
	"time"
)

// This test is explicitly enabled against development Turso. It only touches
// a randomly named table of its own and reports errors without connection details.
func TestDevelopmentTurso(t *testing.T) {
	t.Parallel()
	if os.Getenv("UNIVERSE_TEST_TURSO") != "1" {
		t.Skip("set UNIVERSE_TEST_TURSO=1 to run against development Turso")
	}
	db, err := OpenTurso(os.Getenv("TURSO_DATABASE_URL"), os.Getenv("TURSO_AUTH_TOKEN"))
	if err != nil {
		t.Fatal("development Turso configuration invalid")
	}
	closeTestDB(t, db)
	var random [10]byte
	if _, err := rand.Read(random[:]); err != nil {
		t.Fatal("unable to allocate probe ID")
	}
	table := "universe_task02_probe_" + hex.EncodeToString(random[:])
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		t.Fatalf("development connection failed (%T)", err)
	}

	t.Run("schema_rollback", func(t *testing.T) {
		testDevelopmentSchemaRollback(t, ctx, db)
	})

	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := db.ExecContext(cleanup, "DROP TABLE IF EXISTS "+table); err != nil {
			t.Errorf("development probe cleanup failed (%T)", err)
		}
	})
	if _, err := db.ExecContext(ctx, "CREATE TABLE "+table+" (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision >= 1))"); err != nil {
		t.Fatalf("development probe create failed (%T)", err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO "+table+" VALUES (1, 1)"); err != nil {
		t.Fatalf("development probe insert failed (%T)", err)
	}

	forced := errors.New("force rollback")
	err = transact(ctx, db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "UPDATE "+table+" SET revision = 2 WHERE id = 1"); err != nil {
			return err
		}
		return forced
	})
	if !errors.Is(err, forced) {
		t.Fatalf("could not exercise rollback (%T)", err)
	}
	readRevision := func(want int) {
		t.Helper()
		var revision int
		err := db.QueryRowContext(ctx, "SELECT revision FROM "+table+" WHERE id = 1").Scan(&revision)
		if err != nil || revision != want {
			t.Fatalf("revision = %d, want %d (query error type %T)", revision, want, err)
		}
	}
	readRevision(1)

	results := make(chan error, 2)
	start := make(chan struct{})
	for i := 0; i < cap(results); i++ {
		go func() {
			<-start
			results <- transact(ctx, db, func(tx *sql.Tx) error {
				return expectChange(tx.ExecContext(ctx, "UPDATE "+table+" SET revision = 2 WHERE id = 1 AND revision = 1"))
			})
		}()
	}
	close(start)
	successes, conflicts := 0, 0
	for i := 0; i < cap(results); i++ {
		result := <-results
		switch {
		case result == nil:
			successes++
		case errors.Is(result, ErrConflict):
			conflicts++
		default:
			t.Errorf("concurrent write failed (%T)", result)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("got %d successful writes and %d conflicts, want 1 of each", successes, conflicts)
	}
	readRevision(2)
}

func testDevelopmentSchemaRollback(t *testing.T, ctx context.Context, db *sql.DB) {
	const tableCount = "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'"
	var tables int
	if err := db.QueryRowContext(ctx, tableCount).Scan(&tables); err != nil {
		t.Fatalf("development schema discovery failed (%T)", err)
	}
	if tables != 0 {
		t.Skip("schema rollback check requires an empty development database")
	}

	forced := errors.New("rollback test schema")
	inputPath := sampleImport(t)
	initial := loadSample(t, inputPath)
	writeInput(t, inputPath, "server/state.json", `{"fold.example":false}`)
	delta := loadSample(t, inputPath)

	for _, schema := range []Schema{UniverseSchema, MCPSchema} {
		var phase string
		err := transact(ctx, db, func(tx *sql.Tx) error {
			phase = "apply"
			if err := migrateCurrentSchema(ctx, tx, schema); err != nil {
				return err
			}
			phase = "repeat"
			if err := migrateCurrentSchema(ctx, tx, schema); err != nil {
				return err
			}
			if schema == UniverseSchema {
				phase = "baseline import"
				if err := applyImportTx(ctx, tx, initial, ""); err != nil {
					return err
				}
				phase = "delta import"
				if err := applyImportTx(ctx, tx, delta, initial.Fingerprint()); err != nil {
					return err
				}
				phase = "atomic API state batch"
				owner := Request{Actor: "user"}
				if err := tx.QueryRowContext(ctx, "SELECT "+legacyOwnerID).Scan(&owner.UserID); err != nil {
					return err
				}
				next, err := changeStateTx(ctx, tx, owner, nil, `{"fold.example":true,"fold.new":false}`)
				if err != nil {
					return err
				}
				var count int
				if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM api_mutations WHERE revision <= ?`, next).Scan(&count); err != nil {
					return err
				}
				if count != 2 {
					return errors.New("state change did not record two before-images")
				}
				if _, err := changeStateTx(ctx, tx, owner, new(int64), `{"fold.example":false}`); !errors.Is(err, ErrConflict) {
					return errors.New("stale state revision was accepted")
				}
				phase = "content summary after replace"
				if _, err := tx.ExecContext(ctx, `REPLACE INTO content_items SELECT * FROM content_items WHERE kind='catalog'`); err != nil {
					return err
				}
				if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM content_index_discrepancies").Scan(&count); err != nil {
					return err
				}
				if count != 0 {
					return errors.New("replacement caused content index drift")
				}

			}
			return forced
		})
		if !errors.Is(err, forced) {
			t.Fatalf("development schema %s %s failed (%T)", schema, phase, err)
		}
		if err := db.QueryRowContext(ctx, tableCount).Scan(&tables); err != nil || tables != 0 {
			t.Fatalf("development schema rollback left %d tables (query error type %T)", tables, err)
		}
	}
}

// Exercise the actual migration and the book/preference transaction on the dev
// database. The synthetic account, schema changes and data are all rolled back.
func TestDevelopmentPhrasebookTransaction(t *testing.T) {
	t.Parallel()
	if !PhrasebookEnabled {
		t.Skip("prepare build keeps the phrasebook disabled")
	}
	if os.Getenv("UNIVERSE_TEST_TURSO") != "1" {
		t.Skip("development Turso only")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	db, err := OpenTurso(os.Getenv("TURSO_DATABASE_URL"), os.Getenv("TURSO_AUTH_TOKEN"))
	if err != nil {
		t.Fatal("invalid development configuration")
	}
	closeTestDB(t, db)
	rollback := errors.New("end phrasebook rehearsal")
	stage := "migrate"
	err = transact(ctx, db, func(tx *sql.Tx) error {
		if err := migrateCurrentSchema(ctx, tx, UniverseSchema); err != nil {
			return err
		}
		stage = "create synthetic account"
		r := Request{Actor: "user"}
		if err := tx.QueryRowContext(ctx, `INSERT INTO users(id,email) VALUES(lower(hex(randomblob(16))),lower(hex(randomblob(16))) || '@example.invalid') RETURNING id`).Scan(&r.UserID); err != nil {
			return err
		}
		stage = "write phrasebook"
		snapshot := contentSnapshot{Body: []byte(`{"baseLanguageTag":"ru","languages":[{"id":"tr","label":"Турецкий","tag":"tr","direction":"ltr"}],"categories":[],"phrases":[]}`)}
		if _, err := saveContent(ctx, tx, r, Phrasebook, "phrasebook", nil, &snapshot, nil); err != nil {
			return err
		}
		stage = "select"
		if rev, err := selectPhrasebookLanguage(ctx, tx, r.UserID, 0, "tr"); err != nil || rev != 1 {
			return errors.New("selection failed")
		}
		stage = "delete"
		if _, err := saveContent(ctx, tx, r, Phrasebook, "phrasebook", &snapshot, nil, nil); err != nil {
			return err
		}
		p, err := readPhrasebookPreference(ctx, tx, r.UserID)
		if err != nil {
			return err
		}
		if p.Revision != 2 || p.LanguageID != nil {
			return errors.New("reset failed")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatalf("development phrasebook %s failed (%T)", stage, err)
	}
}
