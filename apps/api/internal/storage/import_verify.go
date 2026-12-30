package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"
)

// VerifyImport reads a consistent snapshot back from the target and checks its
// canonical digest against the committed receipt.
func VerifyImport(ctx context.Context, db *sql.DB) (*ImportSnapshot, error) {
	var snapshot *ImportSnapshot
	err := transact(ctx, db, func(tx *sql.Tx) error {
		receipt, err := readReceipt(ctx, tx)
		if err != nil {
			return errors.New("import receipt unavailable")
		}
		snapshot, err = verifyImportTx(ctx, tx, receipt)
		return err
	})
	return snapshot, err
}

func verifyImportTx(ctx context.Context, tx *sql.Tx, receipt importReceipt) (*ImportSnapshot, error) {
	s := &ImportSnapshot{
		state: map[string]bool{},
		auth:  AuthState{Sessions: map[string]time.Time{}, Sends: []time.Time{}},
	}
	var revision int64
	if err := tx.QueryRowContext(ctx, "SELECT coalesce(max(revision), 0) FROM change_log WHERE user_id = "+legacyOwnerID).
		Scan(&revision); err != nil || revision != receipt.Revision {
		return nil, errors.New("target revision differs from import receipt")
	}
	var orphan int
	if err := tx.QueryRowContext(ctx, `
		SELECT count(*) FROM document_aliases a LEFT JOIN content_items i
		ON i.user_id = a.user_id AND i.kind = 'document' AND i.id = a.document_id
		WHERE a.user_id = `+legacyOwnerID+` AND i.id IS NULL`).Scan(&orphan); err != nil || orphan != 0 {
		return nil, errors.New("target has invalid document aliases")
	}
	var inconsistent bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM content_all_index_discrepancies WHERE user_id="+legacyOwnerID+")").Scan(&inconsistent); err != nil {
		return nil, err
	}
	if inconsistent {
		return nil, errors.New("imported content index differs from source data")
	}
	if err := readImportRows(ctx, tx, s); err != nil {
		return nil, err
	}
	if digestJSON(s.static) != receipt.Static || s.Fingerprint() != receipt.Snapshot {
		return nil, errors.New("target content differs from import receipt")
	}
	return s, nil
}

func readImportRows(ctx context.Context, tx *sql.Tx, s *ImportSnapshot) error {
	for _, group := range []struct {
		label, query string
		scan         func(*sql.Rows) error
	}{
		{"sources", "SELECT path, data FROM import_sources WHERE user_id = " + legacyOwnerID + " ORDER BY path", func(row *sql.Rows) error {
			var entry inputSource
			if err := row.Scan(&entry.Path, &entry.Data); err != nil {
				return err
			}
			if entry.Path == deletedCardSource {
				var marker importVault
				if json.Unmarshal(entry.Data, &marker) != nil || !marker.Deleted {
					return errors.New("invalid card deletion marker")
				}
				s.vault = append(s.vault, marker)
				return nil
			}
			s.static.Sources = append(s.static.Sources, entry)
			return nil
		}},
		{"content", "SELECT kind, id, sort_order, body FROM content_items WHERE user_id = " + legacyOwnerID + " ORDER BY kind, sort_order, id", func(row *sql.Rows) error {
			var entry Content
			var body string
			if err := row.Scan(&entry.Kind, &entry.ID, &entry.SortOrder, &body); err != nil {
				return err
			}
			entry.Body = json.RawMessage(body)
			if !json.Valid(entry.Body) {
				return errors.New("invalid stored content")
			}
			s.static.Content = append(s.static.Content, entry)
			return nil
		}},
		{"aliases", "SELECT legacy_key, document_id FROM document_aliases WHERE user_id = " + legacyOwnerID + " ORDER BY legacy_key", func(row *sql.Rows) error {
			var entry documentAlias
			if err := row.Scan(&entry.Key, &entry.ID); err != nil {
				return err
			}
			s.static.Aliases = append(s.static.Aliases, entry)
			return nil
		}},
		{"state", "SELECT key, value FROM state_keys WHERE user_id = " + legacyOwnerID + " ORDER BY key", func(row *sql.Rows) error {
			var key string
			var value bool
			if err := row.Scan(&key, &value); err != nil {
				return err
			}
			s.state[key] = value
			return nil
		}},
		{"PIN card", `SELECT id,kind,fingerprint,revision,envelope,previous,separate_key,separate_pin,name,icon
			FROM private_cards WHERE user_id=` + legacyOwnerID, func(row *sql.Rows) error {
			var entry importVault
			var id, kind string
			var previous []byte
			var separateKey, separatePin bool
			if err := row.Scan(&id, &kind, &entry.Fingerprint, &entry.Revision, &entry.Envelope, &previous, &separateKey, &separatePin, &entry.Name, &entry.Icon); err != nil {
				return err
			}
			if len(s.vault) != 0 || id != s.importedCardID() || kind != "pin" || separateKey || separatePin {
				return errors.New("unexpected private card")
			}
			if previous != nil {
				s.vault = append(s.vault, importVault{Revision: entry.Revision - 1, Envelope: previous})
			}
			s.vault = append(s.vault, entry)
			return nil
		}},
	} {
		if err := scanImportRows(ctx, tx, group.query, group.scan); err != nil {
			return errors.New("unable to verify staged " + group.label)
		}
	}
	return readAuthRows(ctx, tx, &s.auth)
}

func scanImportRows(ctx context.Context, tx *sql.Tx, query string, scan func(*sql.Rows) error) (err error) {
	rows, err := tx.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

// RestoreImport writes a new local export of the verified staging snapshot.
// The verified Vault envelopes are copied directly. Keys stay external.
func RestoreImport(snapshot *ImportSnapshot, destination string) (err error) {
	if err := os.Mkdir(destination, 0o700); err != nil {
		return errors.New("restore destination must be a new directory")
	}
	defer func() {
		if err != nil {
			if cleanupErr := os.RemoveAll(destination); cleanupErr != nil {
				err = errors.Join(err, errors.New("unable to remove incomplete restore"))
			}
		}
	}()
	for _, source := range snapshot.static.Sources {
		if err := writeRestored(destination, source.Path, source.Data); err != nil {
			return err
		}
	}
	for _, entry := range []struct {
		path  string
		value any
	}{{"server/state.json", snapshot.state}, {"server/auth.json", snapshot.auth}} {
		data, err := json.Marshal(entry.value)
		if err != nil {
			return errors.New("unable to encode restored state")
		}
		if err := writeRestored(destination, entry.path, data); err != nil {
			return err
		}
	}
	for i, v := range snapshot.vault {
		path := "server/vault.enc"
		if i+1 < len(snapshot.vault) {
			path += ".prev"
		}
		if err := writeRestored(destination, path, v.Envelope); err != nil {
			return err
		}
	}
	return nil
}

func writeRestored(dir, path string, raw []byte) error {
	path = filepath.FromSlash(path)
	if !filepath.IsLocal(path) {
		return errors.New("invalid restore path")
	}
	filename := filepath.Join(dir, path)
	if err := os.MkdirAll(filepath.Dir(filename), 0o700); err != nil {
		return errors.New("unable to create restore directory")
	}
	if err := os.WriteFile(filename, raw, 0o600); err != nil {
		return errors.New("unable to write restore file")
	}
	return nil
}
