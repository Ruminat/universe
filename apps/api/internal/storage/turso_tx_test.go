package storage

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestCommitUsesTransactionContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	deadline, _ := ctx.Deadline()
	attempts := 0
	cleanup := false
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v3/pipeline" {
			cleanup = true
			if deadline, ok := r.Context().Deadline(); !ok || time.Until(deadline) > 250*time.Millisecond || r.Context().Err() != nil {
				t.Error("expected a short independent budget for transaction cleanup")
			}
			return &http.Response{StatusCode: http.StatusOK, Body: http.NoBody}, nil
		}
		attempts++
		if attempts == 1 {
			const begin = `{"baton":"transaction"}
{"type":"step_begin","step":0,"cols":[]}
{"type":"step_end"}
{"type":"replication_index"}
`
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(begin))}, nil
		}
		if got, ok := r.Context().Deadline(); !ok || !got.Equal(deadline) {
			t.Error("commit did not receive the transaction deadline")
		}
		cancel()
		if !errors.Is(r.Context().Err(), context.Canceled) {
			t.Error("reservation cancellation did not reach commit")
		}
		return nil, context.Canceled
	})
	db := sql.OpenDB(tursoConnector{endpoint: "https://synthetic.invalid", token: "synthetic", transport: transport})
	closeTestDB(t, db)
	err := transact(ctx, db, func(*sql.Tx) error { return nil })
	if !errors.Is(err, context.Canceled) || attempts != 2 || !cleanup {
		t.Fatalf("commit outcome %v after %d requests, cleanup=%t", err, attempts, cleanup)
	}
}

func TestRollbackAfterCancellationHasIndependentCleanupBudget(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	const cursor = `{"baton":"transaction"}
{"type":"step_begin","step":0,"cols":[]}
{"type":"step_end"}
{"type":"replication_index"}
`
	rolledBack := make(chan struct{}, 1)
	closing := make(chan struct{}, 1)
	closeGate, allowClose := context.WithCancel(t.Context())
	defer allowClose()
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v3/pipeline" {
			if deadline, ok := r.Context().Deadline(); !ok || time.Until(deadline) > tursoCleanupTimeout || r.Context().Err() != nil {
				t.Error("expected a live, short context for CLOSE after successful rollback")
			}
			closing <- struct{}{}
			select {
			case <-closeGate.Done():
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
			return &http.Response{StatusCode: http.StatusOK, Body: http.NoBody}, nil
		}
		if ctx.Err() != nil {
			deadline, ok := r.Context().Deadline()
			if !ok || time.Until(deadline) > tursoCleanupTimeout || r.Context().Err() != nil {
				t.Error("expected a live, short context for rollback")
			}
			rolledBack <- struct{}{}
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(cursor))}, nil
	})
	var drain TursoDrain
	db := sql.OpenDB(tursoConnector{endpoint: "https://synthetic.invalid", token: "synthetic", transport: transport, drain: &drain})
	closeTestDB(t, db)
	err := transact(ctx, db, func(*sql.Tx) error {
		cancel()
		// Let database/sql begin the rollback before returning from the request.
		select {
		case <-rolledBack:
		case <-time.After(time.Second):
			t.Error("background rollback did not reach Turso")
		}
		return context.Canceled
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("unexpected transaction error: %v", err)
	}
	select {
	case <-closing:
	case <-time.After(time.Second):
		t.Fatal("the transaction connection was not closed after rollback")
	}
	stopped := make(chan error, 1)
	go func() { stopped <- drain.Close(db) }()
	select {
	case err := <-stopped:
		t.Fatalf("database closed before the driver finished cleanup: %v", err)
	case <-time.After(25 * time.Millisecond):
	}
	allowClose()
	select {
	case err := <-stopped:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("database did not close after the driver finished cleanup")
	}
}
