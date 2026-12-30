package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestShutdownTimeoutWaitsForStartedDelivery(t *testing.T) {
	t.Parallel()
	sessions := &sessionAuth{}
	if !sessions.beginDelivery() {
		t.Fatal("the live API rejected a delivery")
	}
	finish := sync.OnceFunc(sessions.deliveries.Done)
	defer finish()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	accepted, disconnected := make(chan struct{}), make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		close(accepted)
		<-r.Context().Done()
		close(disconnected)
	}), ReadHeaderTimeout: time.Second}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	stopped := make(chan error, 1)
	go func() { stopped <- serveAPI(ctx, server, listener, sessions, 30*time.Millisecond) }()
	defer func() {
		if err := server.Close(); err != nil {
			t.Error(err)
		}
	}()
	client := &http.Client{Timeout: 5 * time.Second}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+listener.Addr().String(), nil)
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		res, err := client.Do(req)
		if err == nil {
			if err := res.Body.Close(); err != nil {
				t.Error(err)
			}
		}
	}()
	select {
	case <-accepted:
	case <-time.After(time.Second):
		t.Fatal("expected an active HTTP handler")
	}
	cancel()
	select {
	case <-disconnected:
	case <-time.After(time.Second):
		t.Fatal("the HTTP timeout did not close the connection")
	}
	select {
	case err := <-stopped:
		t.Fatalf("shutdown returned while delivery was active: %v", err)
	case <-time.After(25 * time.Millisecond):
	}
	finish()
	select {
	case err := <-stopped:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("expected the HTTP shutdown timeout, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("shutdown did not finish after delivery")
	}
	if sessions.beginDelivery() {
		t.Fatal("shutdown accepted a new delivery")
	}
}

func TestShutdownCompletesAcceptedLoginAndDelivery(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	accepted := make(chan struct{})
	draining := make(chan struct{})
	proceed := make(chan struct{})
	deliveryStarted := make(chan struct{})
	finishDelivery := make(chan struct{})
	f.sessions.send = func(ctx context.Context, _, _ string) error {
		close(deliveryStarted)
		select {
		case <-finishDelivery:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(accepted)
		select {
		case <-proceed:
			f.sessions.handle(w, r)
		case <-r.Context().Done():
		}
	}), ReadHeaderTimeout: time.Second}
	server.RegisterOnShutdown(func() { close(draining) })
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	stopped := make(chan error, 1)
	go func() { stopped <- serveAPI(ctx, server, listener, f.sessions, 15*time.Second) }()
	t.Cleanup(func() {
		if err := server.Close(); err != nil {
			t.Error(err)
		}
	})

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, "http://"+listener.Addr().String()+"/api/login/request",
		strings.NewReader(jsonBody(t, map[string]string{"email": f.sessions.email})))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", testAPIOrigin)
	response := make(chan int, 1)
	go func() {
		client := &http.Client{Timeout: 5 * time.Second}
		res, err := client.Do(req)
		if err != nil {
			response <- 0
			return
		}
		if err := res.Body.Close(); err != nil {
			t.Error(err)
		}
		response <- res.StatusCode
	}()
	wait := func(ch <-chan struct{}, label string) {
		t.Helper()
		select {
		case <-ch:
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for %s", label)
		}
	}
	wait(accepted, "accepted request")
	cancel()
	wait(draining, "listener shutdown")
	close(proceed)
	wait(deliveryStarted, "delivery started by accepted request")
	select {
	case status := <-response:
		if status != http.StatusOK {
			t.Fatalf("accepted request returned %d", status)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("accepted request did not complete")
	}
	select {
	case err := <-stopped:
		t.Fatalf("shutdown returned before the email delivery completed: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	close(finishDelivery)
	select {
	case err := <-stopped:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("API did not stop after delivery")
	}
}
