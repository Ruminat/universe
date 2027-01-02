package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"strconv"
	"strings"
	"time"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

type Schema string

const (
	UniverseSchema Schema = "universe"
	MCPSchema      Schema = "mcp"
)

//go:embed migrations/*/*.sql
var migrations embed.FS

//go:embed migrations/universe/010.sql
var phrasebookMigration []byte

func PhrasebookSchemaChecksum() string {
	return fmt.Sprintf("%x", sha256.Sum256(phrasebookMigration))
}

// Migrate applies pending migrations for exactly one schema in a single transaction.
// Every numbered file is a SQL script terminated by a semicolon.
func Migrate(ctx context.Context, db *sql.DB, schema Schema) error {
	if schema != UniverseSchema && schema != MCPSchema {
		return errors.New("unknown database schema")
	}
	// SQLite can exhaust its busy timeout or return immediate SQLITE_BUSY on a
	// deferred read-to-write lock upgrade while another process applies the
	// schema. Retry a rolled-back statement or begin failure, never a commit error.
	const attempts = 10
	for attempt := 1; ; attempt++ {
		var reachedCommit bool
		err := transact(ctx, db, func(tx *sql.Tx) error {
			err := migrateCurrentSchema(ctx, tx, schema)
			if err == nil {
				reachedCommit = true
			}
			return err
		})
		var driverErr *sqlite.Error
		busy := !reachedCommit && errors.As(err, &driverErr) && driverErr.Code()&0xff == sqlite3.SQLITE_BUSY
		// transact joins its errors only when rollback itself failed.
		if _, rollbackFailed := err.(interface{ Unwrap() []error }); !busy || rollbackFailed || attempt >= attempts {
			return err
		}
		if sleepErr := waitMigrationRetry(ctx, attempt); sleepErr != nil {
			return sleepErr
		}
	}
}

func waitMigrationRetry(ctx context.Context, attempt int) error {
	delay := time.Duration(attempt) * 50 * time.Millisecond
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func migrateCurrentSchema(ctx context.Context, tx *sql.Tx, schema Schema) error {
	if err := migrateSchema(ctx, tx, schema, migrations); err != nil || schema != UniverseSchema {
		return err
	}
	// This index is derived and its triggers work with writes from core schema 009.
	if err := migrateDirectory(ctx, tx, migrations, "migrations/content_index", "content_index_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/auth_access", "auth_access_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/auth_access_requests", "auth_access_request_migrations"); err != nil {
		return err
	}
	// Keep OAuth's additive schema separate so the previous API can still start on rollback.
	if err := migrateDirectory(ctx, tx, migrations, "migrations/agent_oauth", "agent_oauth_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcards", "flashcard_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_details", "flashcard_detail_migrations"); err != nil {
		return err
	}
	// Older APIs can still insert cards. Missing progress means a new card.
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_progress", "flashcard_progress_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_review", "flashcard_review_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_identity", "flashcard_identity_migrations"); err != nil {
		return err
	}
	// The previous API can still open the database with these additive tables.
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_activity", "flashcard_activity_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/private_cards", "private_card_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/private_card_keys", "private_card_key_migrations"); err != nil {
		return err
	}
	// The rollback release has already stopped using the old vault table.
	if err := migrateDirectory(ctx, tx, migrations, "migrations/legacy_vault_retirement", "legacy_vault_retirement_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/private_card_aliases", "private_card_alias_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/space_pages", "space_page_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/flashcard_pages", "flashcard_page_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/private_card_pages", "private_card_page_migrations"); err != nil {
		return err
	}
	if err := migrateDirectory(ctx, tx, migrations, "migrations/private_card_colors", "private_card_color_migrations"); err != nil {
		return err
	}
	return recoverMigratedCardFolds(ctx, tx)
}

func migrateSchema(ctx context.Context, tx *sql.Tx, schema Schema, source fs.FS) error {
	// Establish the write lock before inspecting applied versions. Concurrent
	// processes either see the committed versions or receive a retryable DB error.
	const create = "CREATE TABLE IF NOT EXISTS storage_schema (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), name TEXT NOT NULL)"
	if _, err := tx.ExecContext(ctx, create); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO storage_schema VALUES(1, ?) ON CONFLICT DO NOTHING", schema); err != nil {
		return err
	}
	var name string
	if err := tx.QueryRowContext(ctx, "SELECT name FROM storage_schema WHERE singleton = 1").Scan(&name); err != nil {
		return err
	}
	if name != string(schema) {
		return errors.New("database belongs to a different storage schema")
	}
	return migrateDirectory(ctx, tx, source, "migrations/"+string(schema), "schema_migrations")
}

func migrateDirectory(ctx context.Context, tx *sql.Tx, source fs.FS, dir, historyTable string) error {
	files, err := fs.ReadDir(source, dir)
	if err != nil {
		return err
	}
	history := "CREATE TABLE IF NOT EXISTS " + historyTable + " (version INTEGER PRIMARY KEY CHECK (version > 0), checksum TEXT NOT NULL)"
	if _, err := tx.ExecContext(ctx, history); err != nil {
		return err
	}
	applied, err := appliedMigrations(ctx, tx, historyTable)
	if err != nil {
		return err
	}
	latest := len(applied)
	if dir == "migrations/universe" && !PhrasebookEnabled && latest > 10 {
		return errors.New("unsupported database schema version")
	}
	// An older binary can use a newer derived index only when every extra
	// migration explicitly preserves its reader/writer contract and checksum.
	if latest > len(files) {
		if historyTable != "content_index_migrations" {
			return errors.New("unsupported database schema version")
		}
		var compatible int
		err := tx.QueryRowContext(ctx, `SELECT count(*) FROM content_index_migrations m
			JOIN content_index_compatibility c ON c.version=m.version AND c.checksum=m.checksum
			WHERE m.version>? AND c.minimum_version<=?`, len(files), len(files)).Scan(&compatible)
		if err != nil || compatible != latest-len(files) {
			return errors.New("unsupported content index version")
		}
	}
	for index, file := range files {
		version, err := strconv.Atoi(strings.TrimSuffix(file.Name(), ".sql"))
		if file.IsDir() || !strings.HasSuffix(file.Name(), ".sql") || err != nil || version != index+1 {
			return errors.New("migration files must be consecutive numbered SQL files")
		}
		if dir == "migrations/universe" && version >= 10 && !PhrasebookEnabled && latest < version {
			break
		}
		var previous *string
		if version <= latest {
			previous = &applied[version-1]
		}
		if err := applyMigration(ctx, tx, source, path.Join(dir, file.Name()), historyTable, version, previous); err != nil {
			return fmt.Errorf("migration %s/%d: %w", dir, version, err)
		}
	}
	return nil
}

func appliedMigrations(ctx context.Context, tx *sql.Tx, historyTable string) (_ []string, err error) {
	rows, err := tx.QueryContext(ctx, "SELECT version, checksum FROM "+historyTable+" ORDER BY version")
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	var checksums []string
	for rows.Next() {
		var version int
		var checksum string
		if err := rows.Scan(&version, &checksum); err != nil {
			return nil, err
		}
		if version != len(checksums)+1 {
			return nil, errors.New("unsupported or incomplete database migration history")
		}
		checksums = append(checksums, checksum)
	}
	return checksums, rows.Err()
}

func applyMigration(ctx context.Context, tx *sql.Tx, source fs.FS, file, historyTable string, version int, previous *string) error {
	data, err := fs.ReadFile(source, file)
	if err != nil {
		return err
	}
	checksum := fmt.Sprintf("%x", sha256.Sum256(data))
	if previous != nil {
		if *previous != checksum {
			return errors.New("applied migration checksum differs")
		}
		return nil
	}
	if file == "migrations/legacy_vault_retirement/001.sql" {
		var remaining bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM vault_versions)").Scan(&remaining); err != nil {
			return err
		}
		if remaining {
			return errors.New("migrate legacy vaults before removing their table")
		}
	}
	var restore []string
	if file == "migrations/universe/010.sql" {
		// Rebuilding tables drops their attached indexes/triggers. On upgrades this includes the
		// independently versioned content index. Restore them only after copying baseline rows.
		rows, err := tx.QueryContext(ctx, `SELECT sql FROM sqlite_schema WHERE tbl_name IN ('content_items','change_log','document_aliases','api_mutations') AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY rowid`)
		if err != nil {
			return err
		}
		for rows.Next() {
			var definition string
			if err := rows.Scan(&definition); err != nil {
				return errors.Join(err, rows.Close())
			}
			restore = append(restore, definition)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return err
		}
	}
	text := strings.TrimSpace(string(data))
	if !strings.HasSuffix(text, ";") {
		return errors.New("migration must end with a semicolon")
	}
	// SQLite and the Turso driver execute a SQL sequence on the existing
	// transaction and stop at the first failed statement.
	var sequence strings.Builder
	sequence.WriteString(text)
	for _, definition := range restore {
		sequence.WriteByte('\n')
		sequence.WriteString(strings.TrimSuffix(strings.TrimSpace(definition), ";"))
		sequence.WriteByte(';')
	}
	if _, err := tx.ExecContext(ctx, sequence.String()); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO "+historyTable+" (version, checksum) VALUES (?, ?)", version, checksum)
	return err
}
