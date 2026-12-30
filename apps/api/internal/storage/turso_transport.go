package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	turso "turso.tech/database/tursogo-serverless"
)

type tursoReadContextKey struct{}

const (
	tursoRequestTimeout = 5 * time.Second
	tursoCleanupTimeout = 250 * time.Millisecond
)

type tursoConnector struct {
	endpoint, token string
	transport       http.RoundTripper
	drain           *TursoDrain
}

// TursoDrain waits for driver connections that database/sql may still be
// closing asynchronously after a request has returned.
type TursoDrain struct {
	mu      sync.Mutex
	closing bool
	open    sync.WaitGroup
}

func (d *TursoDrain) Open(endpoint, token string) (*sql.DB, error) {
	return openTurso(endpoint, token, d)
}

func (d *TursoDrain) register() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.closing {
		return false
	}
	d.open.Add(1)
	return true
}

func (d *TursoDrain) isClosing() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.closing
}

func (d *TursoDrain) Close(db *sql.DB) error {
	d.mu.Lock()
	d.closing = true
	d.mu.Unlock()
	err := db.Close()
	d.open.Wait()
	return err
}

func (c tursoConnector) Connect(ctx context.Context) (driver.Conn, error) {
	if c.drain != nil && !c.drain.register() {
		return nil, sql.ErrConnDone
	}
	transport := &tursoTransport{base: c.transport}
	client := &http.Client{
		Transport: transport,
		Timeout:   tursoRequestTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	conn, err := turso.NewConnector(c.endpoint, c.token).WithHTTPClient(client).OpenConnection(ctx)
	if err != nil {
		if c.drain != nil {
			c.drain.open.Done()
		}
		return nil, err
	}
	return &tursoConnection{Connection: conn, transport: transport, drain: c.drain}, nil
}

func (c tursoConnector) Driver() driver.Driver {
	return turso.NewConnector(c.endpoint, c.token).Driver()
}

type tursoConnection struct {
	*turso.Connection
	transport *tursoTransport
	invalid   bool
	drain     *TursoDrain
}

func (c *tursoConnection) IsValid() bool { return !c.invalid && c.Connection.IsValid() }

func (c *tursoConnection) Close() error {
	if c.drain != nil {
		defer c.drain.open.Done()
		if c.transport.cleanupContext == nil && c.drain.isClosing() {
			c.transport.cleanupContext = context.Background()
		}
		c.drain = nil
	}
	return c.Connection.Close()
}

func (c *tursoConnection) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	rows, err := c.Connection.QueryContext(ctx, query, args)
	if err == nil || ctx.Value(tursoReadContextKey{}) == nil || c.IsValid() {
		return rows, err
	}
	// database/sql closes the invalid connection synchronously. Keep this
	// best-effort cleanup inside the interrupted read's budget.
	c.transport.cleanupContext = ctx
	// The pinned driver reports protocol EOF with these untyped errors.
	switch err.Error() {
	case "turso: cursor response body ended before the cursor response line", "turso: cursor ended before statement completed":
		return nil, fmt.Errorf("%w: %w", err, io.ErrUnexpectedEOF)
	}
	var syntax *json.SyntaxError
	if errors.As(err, &syntax) && syntax.Error() == "unexpected end of JSON input" {
		return nil, fmt.Errorf("%w: %w", err, io.ErrUnexpectedEOF)
	}
	return rows, err
}

func (c *tursoConnection) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	tx, err := c.Connection.BeginTx(ctx, opts)
	if err != nil {
		return tx, err
	}
	return &tursoTransaction{tx, ctx, c}, nil
}

type tursoTransaction struct {
	driver.Tx
	ctx  context.Context
	conn *tursoConnection
}

func (t *tursoTransaction) Commit() error {
	return t.finish(t.ctx, tursoRequestTimeout, t.Tx.Commit)
}

func (t *tursoTransaction) Rollback() error {
	err := t.finish(context.WithoutCancel(t.ctx), tursoCleanupTimeout, t.Tx.Rollback)
	if t.ctx.Err() != nil {
		t.conn.invalid = true
		t.conn.transport.cleanupContext = context.WithoutCancel(t.ctx)
	}
	return err
}

func (t *tursoTransaction) finish(parent context.Context, timeout time.Duration, run func() error) error {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	// The driver uses Background for COMMIT and ROLLBACK.
	transport := t.conn.transport
	transport.transactionContext = ctx
	err := run()
	transport.transactionContext = nil
	if err != nil {
		// Discard the stream if the transaction's outcome is unknown.
		t.conn.invalid = true
		transport.cleanupContext = context.WithoutCancel(t.ctx)
	}
	return err
}

// Each transport belongs to one driver connection. database/sql serializes
// access to that connection, including the cleanup request on Close.
type tursoTransport struct {
	base               http.RoundTripper
	cleanupContext     context.Context
	transactionContext context.Context
}

func (t *tursoTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if t.transactionContext != nil {
		return t.base.RoundTrip(req.Clone(t.transactionContext))
	}
	if t.cleanupContext != nil {
		ctx, cancel := context.WithTimeout(t.cleanupContext, tursoCleanupTimeout)
		t.cleanupContext = nil
		if err := ctx.Err(); err != nil {
			cancel()
			return nil, err
		}
		resp, err := t.base.RoundTrip(req.Clone(ctx))
		if err != nil {
			cancel()
			return nil, err
		}
		resp.Body = &tursoCleanupBody{resp.Body, cancel}
		return resp, nil
	}
	resp, err := t.base.RoundTrip(req)
	if err == nil && resp.StatusCode == http.StatusNotFound && req.Context().Value(tursoReadContextKey{}) != nil &&
		strings.HasSuffix(req.URL.Path, "/v3/cursor") && tursoCursorHasBaton(req) {
		return nil, errors.Join(turso.ErrSessionLost, resp.Body.Close())
	}
	return resp, err
}

func tursoCursorHasBaton(req *http.Request) bool {
	if req.GetBody == nil {
		return false
	}
	body, err := req.GetBody()
	if err != nil {
		return false
	}
	var input struct{ Baton string }
	err = json.NewDecoder(body).Decode(&input)
	return body.Close() == nil && err == nil && input.Baton != ""
}

type tursoCleanupBody struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (b *tursoCleanupBody) Close() error {
	defer b.cancel()
	return b.ReadCloser.Close()
}
