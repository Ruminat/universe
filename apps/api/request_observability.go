package main

import (
	"database/sql"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

type observedResponse struct {
	http.ResponseWriter
	status int
}

func (w *observedResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *observedResponse) WriteHeader(status int) {
	if w.status == 0 && status >= 200 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *observedResponse) Write(body []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(body)
}

func limitRequestBody(w http.ResponseWriter, body io.ReadCloser, maximum int64) io.ReadCloser {
	if response, ok := w.(*observedResponse); ok {
		w = response.Unwrap()
	}
	return http.MaxBytesReader(w, body, maximum)
}

func observeRequests(next http.Handler, db *sql.DB, logger *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		operation := observedOperation(r.URL.Path)
		if operation == "" {
			next.ServeHTTP(w, r)
			return
		}

		start := time.Now()
		response := &observedResponse{ResponseWriter: w}
		next.ServeHTTP(response, r)
		status := response.status
		if status == 0 {
			status = http.StatusOK
		}
		stats := db.Stats()
		logger.Info("universe request", "operation", operation, "status", status,
			"duration_ms", time.Since(start).Milliseconds(),
			"db_in_use", stats.InUse, "db_wait_count_total", stats.WaitCount,
			"db_wait_ms_total", stats.WaitDuration.Milliseconds())
	})
}

// Record only fixed operation names. Request paths can contain private record IDs.
func observedOperation(path string) string {
	switch path {
	case "/api/login/session":
		return "session"
	case "/api/login/request":
		return "email_request"
	case "/api/login/verify":
		return "email_verify"
	case "/api/v1/content-summary":
		return "content_summary"
	case "/api/v1/flashcards", "/internal/v1/flashcards/list":
		return "flashcard_list"
	case "/api/v1/flashcards/study":
		return "flashcard_study"
	case "/api/v1/flashcards/activity":
		return "flashcard_activity"
	case "/api/v1/flashcards/activity/zone":
		return "flashcard_activity_zone"
	case "/api/v1/flashcards/reviews":
		return "flashcard_reviews"
	case "/api/v1/flashcards/import":
		return "flashcard_import"
	case "/api/v1/flashcards/page":
		return "flashcard_page"
	case "/internal/v1/flashcards":
		return "flashcard_create"
	case "/api/state", "/api/v1/state":
		return "state"
	case "/internal/ready":
		return "database_readiness"
	}
	if strings.HasPrefix(path, "/api/v1/flashcards/") && strings.HasSuffix(path, "/review") {
		return "flashcard_review"
	}
	if strings.HasPrefix(path, "/api/v1/content/") {
		return "content"
	}
	if path == "/api/v1/sections" || path == "/internal/v1/sections" ||
		strings.HasPrefix(path, "/api/v1/sections/") || strings.HasPrefix(path, "/internal/v1/sections/") {
		return "space_sections"
	}
	if path == "/api/v1/pages" || path == "/internal/v1/pages" ||
		strings.HasPrefix(path, "/api/v1/pages/") || strings.HasPrefix(path, "/internal/v1/pages/") {
		return "space_pages"
	}
	return ""
}
