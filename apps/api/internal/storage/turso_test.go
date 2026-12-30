package storage

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"syscall"
	"testing"
	"testing/iotest"
	"time"

	turso "turso.tech/database/tursogo-serverless"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestTursoTransportFailures(t *testing.T) {
	t.Parallel()
	disconnected := errors.New("synthetic connection failure")
	for _, tc := range []struct {
		name      string
		want      error
		transport roundTripFunc
	}{
		{"network", disconnected, func(*http.Request) (*http.Response, error) { return nil, disconnected }},
		{"timeout", context.DeadlineExceeded, func(r *http.Request) (*http.Response, error) {
			<-r.Context().Done()
			return nil, r.Context().Err()
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := &http.Client{Transport: tc.transport, Timeout: 50 * time.Millisecond}
			connector := turso.NewConnector("https://synthetic.invalid", "synthetic").WithHTTPClient(client)
			db := sql.OpenDB(connector)
			closeTestDB(t, db)
			err := Migrate(t.Context(), db, UniverseSchema)
			if err == nil {
				t.Fatal("migration succeeded despite failed transport")
			}
			if errors.Is(tc.want, context.DeadlineExceeded) {
				var timeout interface{ Timeout() bool }
				if !errors.As(err, &timeout) || !timeout.Timeout() {
					t.Fatalf("expected a timeout, got %v", err)
				}
			} else if !errors.Is(err, tc.want) {
				t.Fatalf("expected a network error, got %v", err)
			}
		})
	}
}

func TestSessionReadRecoversFromTursoTransportFailure(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		status, reads int
	}{
		{http.StatusBadGateway, 2},
		{http.StatusUnauthorized, 1},
	} {
		t.Run(http.StatusText(tc.status), func(t *testing.T) {
			reads := 0
			client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				status, body := http.StatusOK, "{}"
				if r.URL.Path == "/v3/cursor" {
					reads++
					if reads == 1 {
						status, body = tc.status, "synthetic rejection"
					} else {
						body = `{"baton":"fixture"}
{"type":"step_begin","step":0,"cols":[{"name":"user_id"},{"name":"email"},{"name":"expires_at"},{"name":"expires_nanos"}]}
{"type":"row","row":[{"type":"text","value":"fixture-user"},{"type":"text","value":"fixture@example.test"},{"type":"integer","value":"100"},{"type":"integer","value":"0"}]}
{"type":"step_end"}
{"type":"step_begin","step":1,"cols":[]}
{"type":"step_end"}
{"type":"replication_index"}
`
					}
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
			db := sql.OpenDB(turso.NewConnector("https://synthetic.invalid", "synthetic").WithHTTPClient(client))
			closeTestDB(t, db)
			account, err := NewUniverse(db).SessionAccount(t.Context(), strings.Repeat("ab", 32), time.Unix(0, 0))
			if reads != tc.reads {
				t.Fatalf("got %d reads, want %d", reads, tc.reads)
			}
			if tc.reads == 2 && (err != nil || account.UserID != "fixture-user" || account.Email != "fixture@example.test") {
				t.Fatalf("read did not recover: %v", err)
			}
			if tc.reads == 1 && err == nil {
				t.Fatal("expected a permanent authentication error")
			}
		})
	}
}

func TestContentReadTursoRetry(t *testing.T) {
	t.Parallel()
	const cursorEnd = `{"type":"step_end"}
{"type":"step_begin","step":1,"cols":[]}
{"type":"step_end"}
{"type":"replication_index"}
`
	const listCursor = `{"baton":"fixture"}
{"type":"step_begin","step":0,"cols":[{},{},{},{},{},{}]}
{"type":"row","row":[{"type":"text","value":"document"},{"type":"text","value":"first"},{"type":"integer","value":"2"},{"type":"text","value":"{}"},{"type":"integer","value":"7"},{"type":"text","value":"v7"}]}
`
	const itemCursor = `{"baton":"fixture"}
{"type":"step_begin","step":0,"cols":[{},{},{},{}]}
{"type":"row","row":[{"type":"integer","value":"2"},{"type":"text","value":"{}"},{"type":"integer","value":"7"},{"type":"text","value":"v7"}]}
` + cursorEnd
	const deletedCursor = `{"baton":"fixture"}
{"type":"step_begin","step":0,"cols":[{},{},{},{}]}
{"type":"row","row":[{"type":"integer","value":"0"},{"type":"null"},{"type":"integer","value":"7"},{"type":"text","value":""}]}
` + cursorEnd
	lookup := func(ctx context.Context, u *Universe) ([]Content, error) {
		return u.LookupContent(ctx, "fixture-user", Document, []string{"first"})
	}
	browse := func(ctx context.Context, u *Universe) ([]Content, error) {
		return u.Browse(ctx, "fixture-user", ContentPage{Kind: Document, Limit: 2})
	}
	item := func(ctx context.Context, u *Universe) ([]Content, error) {
		result, err := u.ContentItem(ctx, "fixture-user", Document, "first")
		return []Content{result}, err
	}
	for _, tc := range []struct {
		name      string
		read      func(context.Context, *Universe) ([]Content, error)
		firstCode int
		streamErr error
		firstBody string
		cursor    string
		attempts  int
		wantError error
	}{
		{"lookup interrupted after a row", lookup, http.StatusOK, io.ErrUnexpectedEOF, listCursor, listCursor + cursorEnd, 2, nil},
		{"lookup ends cleanly before completion", lookup, http.StatusOK, nil, listCursor, listCursor + cursorEnd, 2, nil},
		{"lookup ends inside a JSON row", lookup, http.StatusOK, nil, listCursor + `{"type":"row`, listCursor + cursorEnd, 2, nil},
		{"lookup TCP reset", lookup, http.StatusOK, &net.OpError{Op: "read", Net: "tcp", Err: syscall.ECONNRESET}, listCursor, listCursor + cursorEnd, 2, nil},
		{"legacy browse temporarily unavailable", browse, http.StatusServiceUnavailable, nil, listCursor, listCursor + cursorEnd, 2, nil},
		{"singleton temporarily unavailable", item, http.StatusBadGateway, nil, listCursor, itemCursor, 2, nil},
		{"deleted singleton", item, 0, nil, listCursor, deletedCursor, 1, ErrMissing},
		{"authorization failure", lookup, http.StatusUnauthorized, nil, "", "", 1, nil},
		{"endpoint not found without a baton", lookup, http.StatusNotFound, nil, "", "", 1, nil},
		{"failed retry", lookup, http.StatusServiceUnavailable, nil, "", "", 2, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			attempts := 0
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			deadline, _ := ctx.Deadline()
			transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
				status, body := http.StatusOK, io.Reader(strings.NewReader("{}"))
				if r.URL.Path == "/v3/cursor" {
					attempts++
					if got, ok := r.Context().Deadline(); !ok || !got.Equal(deadline) {
						t.Error("attempt did not use the original deadline")
					}
					switch {
					case tc.firstCode == http.StatusOK && attempts == 1:
						body = strings.NewReader(tc.firstBody)
						if tc.streamErr != nil {
							body = io.MultiReader(body, iotest.ErrReader(tc.streamErr))
						}
					case tc.firstCode != 0 && (attempts == 1 || tc.cursor == ""):
						status = tc.firstCode
					default:
						body = strings.NewReader(tc.cursor)
					}
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(body)}, nil
			})
			db := sql.OpenDB(tursoConnector{endpoint: "https://synthetic.invalid", token: "synthetic", transport: transport})
			db.SetMaxOpenConns(1)
			closeTestDB(t, db)
			items, err := tc.read(ctx, NewUniverse(db))
			if attempts != tc.attempts {
				t.Fatalf("got %d attempts, want %d (error: %v)", attempts, tc.attempts, err)
			}
			if tc.cursor == "" {
				var httpErr *turso.HTTPError
				if !errors.As(err, &httpErr) || httpErr.StatusCode != tc.firstCode || len(items) != 0 {
					t.Fatalf("expected HTTP %d and no items, got %v, %v", tc.firstCode, items, err)
				}
				return
			}
			if !errors.Is(err, tc.wantError) || len(items) != 1 || items[0].ID != "first" || items[0].Kind != Document || items[0].Revision != 7 {
				t.Fatalf("unexpected content: %v, %v", items, err)
			}
			if tc.wantError == nil && (items[0].Version != "v7" || items[0].SortOrder != 2 || string(items[0].Body) != "{}") {
				t.Fatalf("incomplete content after retry: %v", items)
			}
		})
	}
}

func TestContentReadRecoversFromExpiredTursoBaton(t *testing.T) {
	t.Parallel()
	const cursor = `{"baton":"fixture"}
{"type":"step_begin","step":0,"cols":[]}
{"type":"step_end"}
{"type":"step_begin","step":1,"cols":[]}
{"type":"step_end"}
{"type":"replication_index"}
`
	attempts := 0
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		status, body := http.StatusOK, "{}"
		if r.URL.Path == "/v3/cursor" {
			attempts++
			if got, want := tursoCursorHasBaton(r), attempts == 2 || attempts == 4; got != want {
				t.Errorf("attempt %d has baton = %t, want %t", attempts, got, want)
			}
			status, body = http.StatusOK, cursor
			if attempts%2 == 0 {
				status, body = http.StatusNotFound, "expired"
			}
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	db := sql.OpenDB(tursoConnector{endpoint: "https://synthetic.invalid", token: "synthetic", transport: transport})
	db.SetMaxOpenConns(1)
	closeTestDB(t, db)
	u := NewUniverse(db)
	for range 2 {
		if _, err := u.LookupContent(t.Context(), "fixture-user", Document, []string{"first"}); err != nil {
			t.Fatal(err)
		}
	}
	if attempts != 3 {
		t.Fatalf("got %d cursor requests, want 3", attempts)
	}
	_, err := db.ExecContext(t.Context(), "UPDATE some_fixture SET counter = counter + 1")
	var httpErr *turso.HTTPError
	if !errors.As(err, &httpErr) || httpErr.StatusCode != http.StatusNotFound || attempts != 4 {
		t.Fatalf("expected a single failed write with HTTP 404, got %d total attempts, error %v", attempts, err)
	}
}

func TestInterruptedReadCleanupUsesTursoReadContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	deadline, _ := ctx.Deadline()
	attempts := 0
	cleanedUp := false
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v3/pipeline" {
			cleanedUp = true
			got, ok := r.Context().Deadline()
			if !ok || got.After(deadline) {
				t.Error("closing the broken stream can exceed the read deadline")
			}
			cancel()
			if err := r.Context().Err(); !errors.Is(err, context.Canceled) {
				t.Errorf("read cancellation did not cancel stream cleanup: %v", err)
				return nil, errors.New("stop synthetic cleanup")
			}
			return nil, r.Context().Err()
		}
		attempts++
		if attempts == 1 {
			return &http.Response{StatusCode: http.StatusBadGateway, Body: http.NoBody}, nil
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(io.MultiReader(
			strings.NewReader("{\"baton\":\"broken\"}\n"), iotest.ErrReader(io.ErrUnexpectedEOF)))}, nil
	})
	db := sql.OpenDB(tursoConnector{endpoint: "https://synthetic.invalid", token: "synthetic", transport: transport})
	db.SetMaxOpenConns(1)
	closeTestDB(t, db)
	items, err := NewUniverse(db).LookupContent(ctx, "fixture-user", Document, []string{"first"})
	if attempts != 2 || !cleanedUp || len(items) != 0 || !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("unexpected result: attempts=%d cleanup=%t items=%v error=%v", attempts, cleanedUp, items, err)
	}
	if open := db.Stats().OpenConnections; open != 0 {
		t.Fatalf("broken connection is still in the pool: %d", open)
	}
}
