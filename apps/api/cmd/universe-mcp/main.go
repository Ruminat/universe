package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"
	"time"
	"universe-api/internal/mcpserver"
	"universe-api/internal/storage"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}

func run(args []string) (err error) {
	if len(args) == 0 {
		return errors.New("usage: universe-mcp serve|issue|revoke [options]")
	}
	command := args[0]
	if command != "serve" && command != "issue" && command != "revoke" {
		return errors.New("command must be serve, issue or revoke")
	}
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	sqlite := flags.String("sqlite", "", "separate MCP SQLite file for local or staging use")
	turso := flags.Bool("turso", false, "use TURSO_MCP_DATABASE_URL and TURSO_MCP_AUTH_TOKEN")
	var addr, origin, upstream, scopes, output, id *string
	var ttl *time.Duration
	switch command {
	case "serve":
		addr = flags.String("addr", "127.0.0.1:18093", "loopback listen address")
		origin = flags.String("origin", "", "public HTTPS origin")
		upstream = flags.String("universe", "http://127.0.0.1:18092", "loopback Universe API origin")
	case "issue":
		scopes = flags.String("scopes", "", "comma-separated scopes")
		output = flags.String("out", "", "new 0600 file for the one-time bearer")
		ttl = flags.Duration("ttl", 24*time.Hour, "credential validity (1 minute to 30 days)")
	case "revoke":
		id = flags.String("id", "", "public principal ID returned by issue")
	}
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return errors.New("invalid command flags")
	}
	if flags.NArg() != 0 || (*sqlite == "") == !*turso {
		return errors.New("choose exactly one MCP SQLite file or -turso")
	}
	var db *sql.DB
	var databaseDrain storage.TursoDrain
	if *turso {
		db, err = databaseDrain.Open(os.Getenv("TURSO_MCP_DATABASE_URL"), os.Getenv("TURSO_MCP_AUTH_TOKEN"))
	} else {
		db, err = storage.OpenSQLite(*sqlite)
	}
	if err != nil {
		return errors.New("MCP database configuration invalid")
	}
	defer func() {
		if closeErr := databaseDrain.Close(db); closeErr != nil && err == nil {
			err = errors.New("MCP database close failed")
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := storage.Migrate(ctx, db, storage.MCPSchema); err != nil {
		return errors.New("MCP database migration failed; verify database scope and connectivity")
	}
	store := storage.NewMCP(db)
	switch command {
	case "serve":
		return serve(store, db, *addr, *origin, *upstream)
	case "issue":
		return issue(ctx, store, strings.Split(*scopes, ","), *output, *ttl)
	case "revoke":
		raw, err := hex.DecodeString(*id)
		if err != nil || len(raw) != 16 {
			return errors.New("invalid principal ID")
		}
		if err := store.Revoke(ctx, *id); err != nil {
			return errors.New("MCP revocation failed")
		}
	}
	return nil
}

func issue(ctx context.Context, store *storage.MCP, scopes []string, path string, ttl time.Duration) error {
	if path == "" || len(scopes) > 32 || ttl < time.Minute || ttl > 30*24*time.Hour {
		return errors.New("a new output file, 1–32 unique scopes and valid TTL are required")
	}
	slices.Sort(scopes)
	if len(slices.Compact(slices.Clone(scopes))) != len(scopes) || slices.ContainsFunc(scopes, func(scope string) bool { return !mcpserver.ValidScope(scope) }) {
		return errors.New("invalid or repeated scope")
	}
	principal := storage.MCPPrincipal{ID: randomHex(16), Scopes: scopes}
	token := mcpserver.TokenPrefix + randomHex(32)
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return errors.New("cannot create private bearer file")
	}
	_, writeErr := fmt.Fprintln(file, token)
	closeErr := file.Close()
	if writeErr != nil || closeErr != nil {
		return removeBearer(path, "cannot save private bearer file")
	}
	if err := store.Issue(ctx, principal, token, time.Now().Add(ttl)); err != nil {
		return removeBearer(path, "MCP credential issuance failed")
	}
	fmt.Println(principal.ID)
	return nil
}

func removeBearer(path, reason string) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New(reason + "; could not remove the bearer file")
	}
	return errors.New(reason)
}

func randomHex(size int) string {
	raw := make([]byte, size)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}

func serve(store *storage.MCP, db *sql.DB, addr, origin, upstream string) error {
	host, _, err := net.SplitHostPort(addr)
	ip, parseErr := netip.ParseAddr(host)
	if err != nil || parseErr != nil || !ip.IsLoopback() {
		return errors.New("MCP listen address must be loopback")
	}
	handler, err := mcpserver.New(store, mcpserver.Config{
		PublicOrigin: origin, UniverseURL: upstream, UniverseToken: os.Getenv("UNIVERSE_MCP_AGENT_TOKEN"),
	})
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("/mcp", handler)
	mux.HandleFunc("GET /internal/ready", storage.ReadinessHandler(db, storage.MCPSchema))
	server := &http.Server{
		Addr: addr, Handler: mux, ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 8 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return errors.New("MCP could not listen on the configured loopback address")
	}
	log.Printf("MCP listening on http://%s/mcp", listener.Addr())
	go func() { done <- server.Serve(listener) }()
	select {
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			return errors.Join(err, server.Close())
		}
		return nil
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return errors.New("MCP could not serve on the configured loopback address")
		}
		return nil
	}
}
