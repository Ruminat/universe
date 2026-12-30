package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"
	"universe-api/internal/storage"
)

func migrate(schema storage.Schema, file string, remote, verifyOnly bool) (err error) {
	if schema != storage.UniverseSchema && schema != storage.MCPSchema {
		return errors.New("-schema must be universe or mcp")
	}
	if (file != "") == remote {
		return errors.New("choose exactly one of -sqlite and -turso")
	}
	if verifyOnly && schema != storage.UniverseSchema {
		return errors.New("-verify-content-index requires the universe schema")
	}
	if verifyOnly && !remote {
		if _, err := os.Stat(file); err != nil {
			return err
		}
	}
	var db *sql.DB
	if remote {
		db, err = storage.OpenTurso(os.Getenv("TURSO_DATABASE_URL"), os.Getenv("TURSO_AUTH_TOKEN"))
	} else {
		db, err = storage.OpenSQLite(file)
	}
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := db.Close(); closeErr != nil {
			if remote {
				closeErr = fmt.Errorf("close Turso connection (%T)", closeErr)
			}
			err = errors.Join(err, closeErr)
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if !verifyOnly {
		if err := storage.Migrate(ctx, db, schema); err != nil {
			if remote {
				return fmt.Errorf("migration failed on Turso for %s (%T); verify connection, permissions and schema", schema, err)
			}
			return err
		}
	}
	if schema == storage.UniverseSchema {
		err := storage.VerifyContentIndex(ctx, db)
		if remote && err != nil {
			return fmt.Errorf("content index verification failed on Turso (%T); check connectivity, schema and derived rows", err)
		}
		return err
	}
	return nil
}

func main() {
	schema := flag.String("schema", "", "database schema: universe or mcp")
	file := flag.String("sqlite", "", "path to a local SQLite file")
	remote := flag.Bool("turso", false, "use the Turso database configured in the environment")
	verify := flag.Bool("verify-content-index", false, "compare the Universe index with source rows without applying migrations")
	flag.Parse()
	if err := migrate(storage.Schema(*schema), *file, *remote, *verify); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if *verify {
		fmt.Println("content index verified")
	} else {
		fmt.Printf("%s schema is current\n", *schema)
	}
}
