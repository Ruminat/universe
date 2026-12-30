package main

import (
	"context"
	"crypto/cipher"
	"database/sql"
	"errors"
	"net/http"
	"os"
	"strconv"
	"time"
	"universe-api/internal/storage"
)

func openUniverse(sqlitePath string, turso bool, drain *storage.TursoDrain) (*storage.Universe, *sql.DB, error) {
	var db *sql.DB
	var err error
	switch {
	case sqlitePath != "" && turso:
		return nil, nil, errors.New("choose SQLite or Turso")
	case sqlitePath != "":
		f, err := os.OpenFile(sqlitePath, os.O_CREATE|os.O_RDWR, 0o600)
		if err != nil {
			return nil, nil, errors.New("cannot open SQLite file")
		}
		info, err := f.Stat()
		closeErr := f.Close()
		if err != nil || closeErr != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
			return nil, nil, errors.New("SQLite requires a private regular file")
		}
		db, err = storage.OpenSQLite(sqlitePath)
		if err != nil {
			return nil, nil, err
		}
	case turso:
		db, err = drain.Open(os.Getenv("TURSO_DATABASE_URL"), os.Getenv("TURSO_AUTH_TOKEN"))
	default:
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := storage.Migrate(ctx, db, storage.UniverseSchema); err != nil {
		return nil, nil, errors.Join(errors.New("universe database schema unavailable"), drain.Close(db))
	}
	return storage.NewUniverse(db), db, nil
}

func requestTimeout(handler http.HandlerFunc, duration time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), duration)
		defer cancel()
		handler(w, r.WithContext(ctx))
	}
}

func databaseState(db *storage.Universe) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p := principal(r)
		switch r.Method {
		case http.MethodGet:
		case http.MethodPatch:
			patch, err := decodeStatePatch(w, r, false)
			if err != nil {
				apiError(w, err)
				return
			}
			if _, err := db.ChangeState(r.Context(), storage.Request{UserID: p.userID, Actor: p.actor}, nil, patch.Values); err != nil {
				apiError(w, err)
				return
			}
		default:
			w.Header().Set("Allow", "GET, PATCH")
			apiStatus(w, http.StatusMethodNotAllowed)
			return
		}
		state, err := db.ReadState(r.Context(), p.userID)
		if err != nil {
			apiError(w, err)
			return
		}
		writeJSON(w, state.Values)
	}
}

func listPrivateCards(db *storage.Universe, key cipher.AEAD) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if key == nil {
			apiStatus(w, http.StatusServiceUnavailable)
			return
		}
		userID := principal(r).userID
		cards, err := db.PrivateCards(r.Context(), userID)
		if err != nil {
			apiError(w, err)
			return
		}
		writeJSON(w, cards)
	}
}

func databaseVault(db *storage.Universe, key cipher.AEAD) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := principal(r).userID
		if key == nil {
			apiStatus(w, http.StatusServiceUnavailable)
			return
		}
		card := storage.PrivateCard{Kind: r.PathValue("kind"), ID: r.PathValue("id")}
		if !hexToken(card.ID, 32) || (card.Kind != "pin" && card.Kind != "device" && card.Kind != "markdown") {
			apiStatus(w, http.StatusBadRequest)
			return
		}
		read := func() (vaultDoc, error) {
			return db.ReadCard(r.Context(), userID, key, card)
		}
		switch r.Method {
		case http.MethodGet:
			if since := cachedVaultRevision(r); since > 0 && card.Kind != "markdown" {
				rev, err := db.VaultRevision(r.Context(), userID, card)
				if err != nil {
					apiError(w, err)
					return
				}
				if rev == since {
					vaultUnchanged(w, rev)
					return
				}
			}
			doc, err := read()
			if err != nil {
				apiError(w, err)
				return
			}
			writeJSON(w, doc)
		case http.MethodPut:
			var doc vaultDoc
			if decodeBody(w, r, maxVaultBlob+1024, &doc, false) != nil || doc.Rev < 0 || doc.Rev == 1<<63-1 ||
				doc.Blob == "" || len(doc.Blob) > maxVaultBlob || doc.Appearance != nil &&
				(doc.Rev != 0 || !normalizeVaultAppearance(doc.Appearance, card.Kind)) {
				apiStatus(w, http.StatusBadRequest)
				return
			}
			if doc.Appearance != nil {
				card.Appearance = *doc.Appearance
				doc.Appearance = nil
			}
			query := r.URL.Query()
			if doc.Rev == 0 {
				if pageID := query.Get("pageId"); pageID != "" {
					if !storage.ValidSpaceID(pageID) {
						apiStatus(w, http.StatusBadRequest)
						return
					}
					exists, err := db.HasSpacePage(r.Context(), userID, pageID)
					if err != nil {
						apiError(w, err)
						return
					}
					if !exists {
						apiStatus(w, http.StatusBadRequest)
						return
					}
					card.PageID = pageID
				}
			}
			card.SeparateKey = doc.Rev == 0 && card.Kind != "markdown" && query.Get("separateKey") == "1"
			card.SeparatePin = card.Kind == "pin" && query.Get("separatePin") == "1"
			if doc.Rev == 0 && !card.SeparatePin && card.Kind == "pin" && query.Has("pinRev") {
				id := query.Get("pinSource")
				pinRev, parseErr := strconv.ParseInt(query.Get("pinRev"), 10, 64)
				if parseErr != nil || (id == "" && pinRev != 0) || (id != "" && (pinRev <= 0 || !hexToken(id, 32))) {
					apiStatus(w, http.StatusBadRequest)
					return
				}
				card.PinSource = &storage.PinSource{ID: id, Revision: pinRev}
			}
			if card.Kind != "markdown" {
				card.Fingerprint = storage.VaultFingerprint(doc.Blob)
				if card.Fingerprint == "" {
					apiStatus(w, http.StatusBadRequest)
					return
				}
			}
			rev, err := db.PutCard(r.Context(), userID, key, card, doc)
			if errors.Is(err, storage.ErrConflict) {
				current, err := read()
				if err != nil {
					apiError(w, err)
					return
				}
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(http.StatusConflict)
				writeJSON(w, current)
				return
			}
			if err != nil {
				apiError(w, err)
				return
			}
			writeJSON(w, map[string]int64{"rev": rev})
		case http.MethodPatch:
			appearance, ok := readVaultAppearance(w, r, card.Kind)
			if !ok {
				return
			}
			card.Appearance = appearance
			if err := db.UpdateVaultAppearance(r.Context(), userID, card); err != nil {
				apiError(w, err)
				return
			}
			writeJSON(w, appearance)
		case http.MethodDelete:
			rev, ok := readDeleteRevision(w, r)
			if !ok {
				return
			}
			if err := db.DeleteCard(r.Context(), userID, card, rev); err != nil {
				apiError(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Allow", "GET, PUT, PATCH, DELETE")
			apiStatus(w, http.StatusMethodNotAllowed)
		}
	}
}
