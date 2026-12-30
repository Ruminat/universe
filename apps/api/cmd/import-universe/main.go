package main

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"universe-api/internal/storage"
)

type options struct {
	mode, input, sqlite, expected, receipt, output, asOf string
	turso                                                bool
}

func privateDirectory(path string) (string, error) {
	if path == "" {
		return "", errors.New("private directory path required")
	}
	full, err := filepath.Abs(path)
	if err != nil {
		return "", errors.New("invalid private directory")
	}
	full, err = filepath.EvalSymlinks(full)
	if err != nil {
		return "", errors.New("unable to resolve private directory")
	}
	info, err := os.Stat(full)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return "", errors.New("directory must exclude group and other access")
	}
	for parent := full; ; parent = filepath.Dir(parent) {
		if _, err := os.Lstat(filepath.Join(parent, ".git")); !errors.Is(err, os.ErrNotExist) {
			return "", errors.New("import paths must be outside Git checkouts")
		}
		if filepath.Dir(parent) == parent {
			break
		}
	}
	return full, nil
}

func privatePath(path string) (string, error) {
	if path == "" {
		return "", errors.New("private file path required")
	}
	parent, err := privateDirectory(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	return filepath.Join(parent, filepath.Base(path)), nil
}

func readReceipt(path string) (string, error) {
	filename, err := privatePath(path)
	if err != nil {
		return "", err
	}
	info, err := os.Lstat(filename)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() > 65 {
		return "", errors.New("previous receipt must be a private regular file")
	}
	raw, err := os.ReadFile(filename)
	if err != nil {
		return "", errors.New("unable to read previous receipt")
	}
	fingerprint := strings.TrimSpace(string(raw))
	if decoded, err := hex.DecodeString(fingerprint); err != nil || len(decoded) != 32 {
		return "", errors.New("invalid previous receipt")
	}
	return fingerprint, nil
}

func openDestination(opts options) (*sql.DB, error) {
	if (opts.sqlite == "") == !opts.turso {
		return nil, errors.New("choose exactly one of -sqlite and -turso")
	}
	if opts.turso {
		return storage.OpenTurso(os.Getenv("TURSO_DATABASE_URL"), os.Getenv("TURSO_AUTH_TOKEN"))
	}
	filename, err := privatePath(opts.sqlite)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(filename)
	if errors.Is(err, os.ErrNotExist) && opts.mode == "apply" {
		file, err := os.OpenFile(filename, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil || file.Close() != nil {
			return nil, errors.New("unable to create private staging database")
		}
	} else if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return nil, errors.New("staging database must be a private regular file")
	}
	return storage.OpenSQLite(filename)
}

func writeReceipt(filename, fingerprint string) error {
	file, err := os.OpenFile(filename, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return errors.New("unable to create private receipt")
	}
	_, writeErr := file.WriteString(fingerprint + "\n")
	if errors.Join(writeErr, file.Close()) != nil {
		return errors.New("unable to save private receipt")
	}
	return nil
}

func run(opts options) (err error) {
	at := time.Now()
	if opts.asOf != "" {
		at, err = time.Parse(time.RFC3339Nano, opts.asOf)
		if err != nil {
			return errors.New("invalid snapshot timestamp")
		}
	}
	var snapshot *storage.ImportSnapshot
	if opts.input != "" {
		dir, err := privateDirectory(opts.input)
		if err != nil {
			return err
		}
		snapshot, err = storage.LoadImport(dir)
		if err != nil {
			return err
		}
	}
	switch opts.mode {
	case "dry-run", "apply", "delta":
		if snapshot == nil {
			return errors.New("this mode requires -input")
		}
	case "verify", "restore":
	default:
		return errors.New("choose dry-run, apply, delta, verify or restore")
	}
	if opts.mode == "dry-run" {
		return json.NewEncoder(os.Stdout).Encode(snapshot.Counts(at))
	}
	var previous, receipt string
	if opts.mode == "delta" {
		previous, err = readReceipt(opts.expected)
		if err != nil {
			return err
		}
	}
	if opts.receipt != "" {
		receipt, err = privatePath(opts.receipt)
		if err != nil {
			return err
		}
		if _, err := os.Lstat(receipt); !errors.Is(err, os.ErrNotExist) {
			return errors.New("receipt output must be a new file")
		}
	}
	db, err := openDestination(opts)
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := db.Close(); closeErr != nil {
			err = errors.Join(err, errors.New("unable to close staging database"))
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	if opts.mode == "apply" || opts.mode == "delta" {
		if opts.mode == "apply" {
			if err := storage.Migrate(ctx, db, storage.UniverseSchema); err != nil {
				return errors.New("unable to prepare staging schema")
			}
		}
		if err := storage.ApplyImport(ctx, db, snapshot, previous); err != nil {
			return err
		}
	}
	verified, err := storage.VerifyImport(ctx, db)
	if err != nil {
		return err
	}
	if snapshot != nil && snapshot.Fingerprint() != verified.Fingerprint() {
		return errors.New("staging differs from supplied snapshot")
	}
	if opts.mode == "restore" {
		output, err := privatePath(opts.output)
		if err != nil {
			return err
		}
		if err := storage.RestoreImport(verified, output); err != nil {
			return err
		}
	}
	if receipt != "" {
		if err := writeReceipt(receipt, verified.Fingerprint()); err != nil {
			return err
		}
	}
	return json.NewEncoder(os.Stdout).Encode(verified.Counts(at))
}

func main() {
	var opts options
	flag.StringVar(&opts.mode, "mode", "dry-run", "dry-run, apply, delta, verify or restore")
	flag.StringVar(&opts.input, "input", "", "private staged snapshot directory")
	flag.StringVar(&opts.sqlite, "sqlite", "", "private SQLite staging database")
	flag.BoolVar(&opts.turso, "turso", false, "use the Turso database configured in the environment")
	flag.StringVar(&opts.expected, "expect", "", "private receipt from the previous import")
	flag.StringVar(&opts.receipt, "receipt", "", "write the verified fingerprint to a new private file")
	flag.StringVar(&opts.output, "output", "", "new private restore directory")
	flag.StringVar(&opts.asOf, "as-of", "", "snapshot time for active session counts")
	flag.Parse()
	if err := run(opts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
