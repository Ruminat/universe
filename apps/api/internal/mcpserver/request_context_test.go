package mcpserver

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestToolCallsInheritHTTPDeadlineAndCancellation(t *testing.T) {
	for _, version := range []string{"2025-06-18", "2026-07-28"} {
		t.Run(version, func(t *testing.T) {
			requestContext, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			want, _ := requestContext.Deadline()
			entered := make(chan time.Time, 1)
			finished := make(chan error, 1)
			server := mcp.NewServer(&mcp.Implementation{Name: "synthetic", Version: "1"}, nil)
			register(server, "test_deadline", "Test deadline propagation", false, false,
				func(ctx context.Context, _ struct{}) (struct{}, error) {
					deadline, _ := ctx.Deadline()
					entered <- deadline
					select {
					case <-ctx.Done():
					case <-time.After(6 * time.Second):
					}
					finished <- ctx.Err()
					return struct{}{}, ctx.Err()
				})
			stream := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server },
				&mcp.StreamableHTTPOptions{Stateless: true})
			ctx := context.WithValue(requestContext, principalKey{}, authenticatedPrincipal{requestContext: requestContext})
			body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"test_deadline","arguments":{}`
			if version == "2026-07-28" {
				body += `,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28",
					"io.modelcontextprotocol/clientInfo":{"name":"synthetic","version":"1"},
					"io.modelcontextprotocol/clientCapabilities":{}}`
			}
			body += `}}`
			req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/mcp", strings.NewReader(body))
			req.Header.Set("Accept", "application/json, text/event-stream")
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Mcp-Protocol-Version", version)
			req.Header.Set("Mcp-Method", "tools/call")
			req.Header.Set("Mcp-Name", "test_deadline")
			done := make(chan int, 1)
			go func() {
				response := httptest.NewRecorder()
				stream.ServeHTTP(response, req)
				done <- response.Code
			}()
			select {
			case got := <-entered:
				if !got.Equal(want) {
					t.Errorf("tool deadline %v, want %v", got, want)
				}
			case status := <-done:
				t.Fatalf("MCP responded with HTTP %d without running the tool", status)
			case <-requestContext.Done():
				t.Fatal("MCP tool was not started")
			}
			cancel()
			select {
			case err := <-finished:
				if !errors.Is(err, context.Canceled) {
					t.Fatalf("tool finished with %v", err)
				}
			case <-time.After(time.Second):
				t.Fatal("tool ignored HTTP cancellation")
			}
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("MCP handler stayed open after the tool completed")
			}
		})
	}
}
