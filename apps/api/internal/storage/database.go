// Package storage owns the separate Universe and MCP database schemas.
package storage

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	_ "modernc.org/sqlite"
	turso "turso.tech/database/tursogo-serverless"
)

// OpenSQLite opens a local database without accessing the network.
func OpenSQLite(path string) (*sql.DB, error) {
	if path == "" {
		return nil, errors.New("SQLite path is required")
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	dsn := &url.URL{Scheme: "file", Path: absolute}
	query := dsn.Query()
	query.Add("_pragma", "foreign_keys(1)")
	query.Add("_pragma", "busy_timeout(2500)")
	dsn.RawQuery = query.Encode()
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	return db, nil
}

// OpenTurso uses a database-scoped token. The URL must not contain credentials.
func OpenTurso(endpoint, token string) (*sql.DB, error) {
	return openTurso(endpoint, token, nil)
}

func openTurso(endpoint, token string, drain *TursoDrain) (*sql.DB, error) {
	target, err := url.Parse(endpoint)
	if err != nil || target.Hostname() == "" || target.User != nil || target.RawQuery != "" ||
		target.Fragment != "" || (target.Path != "" && target.Path != "/") {
		return nil, errors.New("invalid Turso database URL")
	}
	switch target.Scheme {
	case "turso", "libsql", "https":
	default:
		return nil, errors.New("database URL must use TLS")
	}
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("database token is required")
	}
	db := sql.OpenDB(tursoConnector{endpoint: target.String(), token: token, transport: http.DefaultTransport, drain: drain})
	db.SetMaxOpenConns(4)
	db.SetConnMaxIdleTime(5 * time.Second)
	return db, nil
}

// retryTursoRead repeats only an explicitly read-only operation after a stream or
// transport failure. Both attempts share the original request deadline.
func retryTursoRead(ctx context.Context, read func(context.Context) error) error {
	ctx = context.WithValue(ctx, tursoReadContextKey{}, true)
	err := read(ctx)
	if ctx.Err() != nil || !transientTursoFailure(err) {
		return err
	}
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) < 250*time.Millisecond {
		return err
	}
	return read(ctx)
}

func transientTursoFailure(err error) bool {
	var httpErr *turso.HTTPError
	if errors.As(err, &httpErr) {
		switch httpErr.StatusCode {
		case http.StatusRequestTimeout, http.StatusInternalServerError, http.StatusBadGateway,
			http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return true
		}
	}
	var transportErr *url.Error
	return errors.As(err, &transportErr) || errors.Is(err, turso.ErrSessionLost) ||
		errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET)
}

func ReadinessHandler(db *sql.DB, schema Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()

		var name string
		err := db.QueryRowContext(ctx, "SELECT name FROM storage_schema WHERE singleton = 1").Scan(&name)
		if err == nil && name == string(UniverseSchema) && schema == UniverseSchema {
			// Compile and execute the same summary query as the Web client without
			// looking up an account. Schema availability alone cannot catch SQL dialect errors.
			_, err = NewUniverse(db).ContentSummarySince(ctx, "", "")
		}
		if err != nil || name != string(schema) {
			http.Error(w, "Database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// transact returns commit failures to the caller, including ambiguous remote commits.
// Callers may reconcile via a stable operation identifier before retrying.
func transact(ctx context.Context, db *sql.DB, run func(*sql.Tx) error) (err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			err = errors.Join(err, rollbackErr)
		}
	}()
	if err := run(tx); err != nil {
		return err
	}
	return tx.Commit()
}
