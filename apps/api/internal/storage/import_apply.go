package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
)

type importReceipt struct {
	Static, Snapshot string
	Revision         int64
}

func readReceipt(ctx context.Context, tx *sql.Tx) (importReceipt, error) {
	var r importReceipt
	err := tx.QueryRowContext(ctx, "SELECT static_digest, snapshot_digest, last_revision FROM import_receipt WHERE singleton = 1").
		Scan(&r.Static, &r.Snapshot, &r.Revision)
	return r, err
}

// ApplyImport baselines an empty legacy owner dataset or applies a final runtime
// delta against the exact baseline fingerprint. The old report and all rows
// are checked before applying a delta. Use only before opening the new writer.
func ApplyImport(ctx context.Context, db *sql.DB, snapshot *ImportSnapshot, expected string) error {
	return transact(ctx, db, func(tx *sql.Tx) error {
		return applyImportTx(ctx, tx, snapshot, expected)
	})
}

func applyImportTx(ctx context.Context, tx *sql.Tx, snapshot *ImportSnapshot, expected string) error {
	if _, err := tx.ExecContext(ctx, "UPDATE import_receipt SET last_revision = last_revision WHERE singleton = 1"); err != nil {
		return errors.New("could not lock import target")
	}
	r, err := readReceipt(ctx, tx)
	switch {
	case errors.Is(err, sql.ErrNoRows) && expected == "":
		if err := initializeImport(ctx, tx, snapshot); err != nil {
			return err
		}
	case err != nil:
		return errors.New("import baseline unavailable")
	default:
		previous, err := verifyImportTx(ctx, tx, r)
		if err != nil {
			return err
		}
		if r.Snapshot == snapshot.Fingerprint() {
			return nil
		}
		if expected == "" || expected != r.Snapshot || r.Static != digestJSON(snapshot.static) {
			return errors.New("delta requires the matching previous receipt and unchanged static input")
		}
		if err := applyRuntimeDelta(ctx, tx, previous, snapshot); err != nil {
			return err
		}
	}
	var revision int64
	if err := tx.QueryRowContext(ctx, "SELECT coalesce(max(revision), 0) FROM change_log WHERE user_id = "+legacyOwnerID).Scan(&revision); err != nil {
		return errors.New("unable to inspect imported revision")
	}
	receipt := importReceipt{digestJSON(snapshot.static), snapshot.Fingerprint(), revision}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO import_receipt VALUES (1, ?, ?, ?) ON CONFLICT(singleton) DO UPDATE SET
		static_digest = excluded.static_digest, snapshot_digest = excluded.snapshot_digest, last_revision = excluded.last_revision`,
		receipt.Static, receipt.Snapshot, receipt.Revision); err != nil {
		return errors.New("unable to store import receipt")
	}
	_, err = verifyImportTx(ctx, tx, receipt)
	return err
}

func initializeImport(ctx context.Context, tx *sql.Tx, s *ImportSnapshot) error {
	var populated int
	if err := tx.QueryRowContext(ctx, `
		SELECT (SELECT count(*) FROM content_items WHERE user_id = `+legacyOwnerID+`) +
		(SELECT count(*) FROM import_sources WHERE user_id = `+legacyOwnerID+`) +
		(SELECT count(*) FROM document_aliases WHERE user_id = `+legacyOwnerID+`) +
		(SELECT count(*) FROM state_keys WHERE user_id = `+legacyOwnerID+`) +
		(SELECT count(*) FROM auth_sessions WHERE user_id = `+legacyOwnerID+`) + (SELECT count(*) FROM auth_challenge) +
		(SELECT count(*) FROM auth_send_times) + (SELECT count(*) FROM private_cards WHERE user_id = `+legacyOwnerID+`) +
		(SELECT count(*) FROM change_log WHERE user_id = `+legacyOwnerID+`)`).Scan(&populated); err != nil || populated != 0 {
		return errors.New("baseline requires an empty legacy owner dataset")
	}
	var ownerID string
	var latestRevision int64
	if err := tx.QueryRowContext(ctx, "SELECT "+legacyOwnerID+", coalesce(max(revision), 0) FROM change_log").
		Scan(&ownerID, &latestRevision); err != nil {
		return errors.New("import owner unavailable")
	}
	sources := make([][]any, 0, len(s.static.Sources))
	content := make([][]any, 0, len(s.static.Content))
	aliases := make([][]any, 0, len(s.static.Aliases))
	state := make([][]any, 0, len(s.state))
	history := make([][]any, 0, len(s.static.Content)+len(s.state)+2)
	now := time.Now().Unix()
	next := func(kind, id string) int64 {
		latestRevision++
		history = append(history, []any{latestRevision, ownerID, kind, id, "put", now})
		return latestRevision
	}
	for _, source := range s.static.Sources {
		sources = append(sources, []any{ownerID, source.Path, source.Data})
	}
	for _, item := range s.static.Content {
		content = append(content, []any{ownerID, item.Kind, item.ID, item.SortOrder, string(item.Body), next(string(item.Kind), item.ID)})
	}
	for _, alias := range s.static.Aliases {
		aliases = append(aliases, []any{ownerID, alias.Key, alias.ID})
	}
	for _, key := range slices.Sorted(maps.Keys(s.state)) {
		state = append(state, []any{ownerID, key, s.state[key], next("state", key)})
	}
	next("auth", "singleton")
	if len(s.vault) != 0 {
		next("vault", "singleton")
	}
	for _, group := range []struct {
		label, insert string
		rows          [][]any
	}{
		{"sources", "INSERT INTO import_sources (user_id, path, data) VALUES ", sources},
		{"content", "INSERT INTO content_items (user_id, kind, id, sort_order, body, revision) VALUES ", content},
		{"aliases", "INSERT INTO document_aliases (user_id, legacy_key, document_id) VALUES ", aliases},
		{"state", "INSERT INTO state_keys (user_id, key, value, revision) VALUES ", state},
		{"history", "INSERT INTO change_log (revision, user_id, entity, entity_id, operation, recorded_at) VALUES ", history},
	} {
		if err := insertImportRows(ctx, tx, group.insert, group.rows); err != nil {
			return fmt.Errorf("baseline insert failed for %s", group.label)
		}
	}
	if err := replaceAuth(ctx, tx, s.auth); err != nil {
		return err
	}
	return replaceImportedCard(ctx, tx, s)
}

func insertImportRows(ctx context.Context, tx *sql.Tx, insert string, rows [][]any) error {
	// Limit variables and write payload. Large private source files go in
	// individual operations even if multiple rows fit the parameter limit.
	for start := 0; start < len(rows); {
		var args []any
		var groups []string
		size, end := 0, start
		for end < len(rows) && end-start < 64 {
			row := rows[end]
			for _, value := range row {
				switch v := value.(type) {
				case []byte:
					size += len(v)
				case string:
					size += len(v)
				}
			}
			if end > start && size > 192<<10 {
				break
			}
			args = append(args, row...)
			groups = append(groups, "("+strings.TrimSuffix(strings.Repeat("?,", len(row)), ",")+")")
			end++
		}
		if _, err := tx.ExecContext(ctx, insert+strings.Join(groups, ","), args...); err != nil {
			return err
		}
		start = end
	}
	return nil
}

func applyRuntimeDelta(ctx context.Context, tx *sql.Tx, old, next *ImportSnapshot) error {
	if err := validateVaultDelta(old.vault, next.vault); err != nil {
		return err
	}
	keys := maps.Clone(old.state)
	maps.Copy(keys, next.state)
	for _, key := range slices.Sorted(maps.Keys(keys)) {
		before, existed := old.state[key]
		after, exists := next.state[key]
		if existed == exists && before == after {
			continue
		}
		if !exists {
			if _, err := tx.ExecContext(ctx, "DELETE FROM state_keys WHERE user_id = "+legacyOwnerID+" AND key = ?", key); err != nil {
				return errors.New("delta state deletion failed")
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO change_log(user_id, entity, entity_id, operation, recorded_at)
				VALUES (`+legacyOwnerID+`, 'state', ?, 'delete', ?)`, key, time.Now().Unix()); err != nil {
				return errors.New("delta state history failed")
			}
			continue
		}
		revision, err := recordChange(ctx, tx, "state", key)
		if err != nil {
			return errors.New("delta state history failed")
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO state_keys(user_id, key, value, revision) VALUES (`+legacyOwnerID+`, ?, ?, ?) ON CONFLICT(user_id, key)
			DO UPDATE SET value = excluded.value, revision = excluded.revision`, key, after, revision); err != nil {
			return errors.New("delta state update failed")
		}
	}
	if digestJSON(old.auth) != digestJSON(next.auth) {
		if err := replaceAuth(ctx, tx, next.auth); err != nil {
			return err
		}
		if _, err := recordChange(ctx, tx, "auth", "singleton"); err != nil {
			return errors.New("delta auth history failed")
		}
	}
	if digestJSON(old.vault) != digestJSON(next.vault) {
		if err := replaceImportedCard(ctx, tx, next); err != nil {
			return err
		}
		if _, err := recordChange(ctx, tx, "vault", "singleton"); err != nil {
			return errors.New("delta Vault history failed")
		}
	}
	return nil
}

func validateVaultDelta(old, next []importVault) error {
	if len(old) > 0 && (len(next) == 0 || old[len(old)-1].Revision > next[len(next)-1].Revision) {
		return errors.New("delta would regress Vault revision")
	}
	for _, prior := range old {
		for _, current := range next {
			if prior.Revision == current.Revision && !bytes.Equal(prior.Envelope, current.Envelope) {
				return errors.New("card ciphertext changed at an existing revision")
			}
		}
	}
	return nil
}

func replaceAuth(ctx context.Context, tx *sql.Tx, auth AuthState) error {
	var ownerID string
	if err := tx.QueryRowContext(ctx, "SELECT "+legacyOwnerID).Scan(&ownerID); err != nil {
		return errors.New("auth owner unavailable")
	}
	for _, query := range []string{
		"DELETE FROM auth_sessions WHERE user_id = " + legacyOwnerID,
		"DELETE FROM auth_challenge",
		"DELETE FROM auth_send_times",
	} {
		if _, err := tx.ExecContext(ctx, query); err != nil {
			return errors.New("unable to reset staged auth")
		}
	}
	var sessions [][]any
	for _, hash := range slices.Sorted(maps.Keys(auth.Sessions)) {
		expiry := auth.Sessions[hash]
		raw, err := hex.DecodeString(hash)
		if err != nil {
			return errors.New("invalid imported session hash")
		}
		sessions = append(sessions, []any{raw, ownerID, expiry.Unix(), expiry.Nanosecond()})
	}
	if err := insertImportRows(ctx, tx, "INSERT INTO auth_sessions(token_hash, user_id, expires_at, expires_nanos) VALUES ", sessions); err != nil {
		return errors.New("unable to import sessions")
	}
	if c := auth.Challenge; c.ID != "" {
		raw, err := hex.DecodeString(c.Hash)
		if err != nil {
			return errors.New("invalid imported challenge hash")
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO auth_challenge VALUES (1, ?, ?, ?, ?, ?)", c.ID, raw,
			c.Expires.Unix(), c.Attempts, c.Expires.Nanosecond()); err != nil {
			return errors.New("unable to import challenge")
		}
	}
	var sends [][]any
	for i, at := range auth.Sends {
		sends = append(sends, []any{i + 1, at.Unix(), at.Nanosecond()})
	}
	if err := insertImportRows(ctx, tx, "INSERT INTO auth_send_times(id, sent_at, sent_nanos) VALUES ", sends); err != nil {
		return errors.New("unable to import auth send history")
	}
	return nil
}

// An imported deletion is part of the signed-off snapshot, never a visible
// card. Retain that marker only in the private import archive for delta checks.
const deletedCardSource = "server/deleted-card.json"

func replaceImportedCard(ctx context.Context, tx *sql.Tx, s *ImportSnapshot) error {
	id := s.importedCardID()
	if _, err := tx.ExecContext(ctx, "DELETE FROM private_cards WHERE user_id="+legacyOwnerID+" AND id=?", id); err != nil {
		return errors.New("unable to reset staged card")
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM import_sources WHERE user_id="+legacyOwnerID+" AND path=?", deletedCardSource); err != nil {
		return errors.New("unable to reset staged deletion marker")
	}
	if len(s.vault) == 0 {
		return nil
	}
	current := s.vault[len(s.vault)-1]
	if current.Deleted {
		raw, err := json.Marshal(current)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO import_sources(user_id,path,data) VALUES ("+legacyOwnerID+",?,?)", deletedCardSource, raw)
		return err
	}
	var previous []byte
	if len(s.vault) > 1 {
		previous = s.vault[0].Envelope
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO private_cards(user_id,id,kind,fingerprint,revision,envelope,previous,name,icon)
		VALUES (`+legacyOwnerID+`,?,'pin',?,?,?,?,?,?)`, id, current.Fingerprint, current.Revision, current.Envelope, previous, current.Name, current.Icon)
	if err != nil {
		return errors.New("unable to import PIN card")
	}
	return nil
}
