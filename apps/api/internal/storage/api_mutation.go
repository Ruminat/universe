package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
	"universe-api/internal/statekey"
)

type Request struct {
	Actor, Key, Fingerprint string
	UserID, AgentID         string
}

type VersionConflict struct {
	Revision int64
}

func (e *VersionConflict) Error() string { return ErrConflict.Error() }
func (e *VersionConflict) Unwrap() error { return ErrConflict }

func (u *Universe) applyRequest(ctx context.Context, request Request, change func(*sql.Tx) (int64, error)) (int64, error) {
	var revision int64
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		// Acquire the write lock before reading the current revision or a replay.
		// This also serializes revocation with an agent mutation.
		if _, err := tx.ExecContext(ctx, "UPDATE import_receipt SET last_revision = last_revision WHERE singleton = 1"); err != nil {
			return err
		}
		if request.AgentID != "" {
			if err := activeAgent(ctx, tx, request.UserID, request.AgentID); err != nil {
				return err
			}
		}
		if request.Key != "" {
			var fingerprint string
			err := tx.QueryRowContext(ctx, "SELECT fingerprint, revision FROM api_requests WHERE user_id = ? AND actor = ? AND request_key = ?",
				request.UserID, request.Actor, request.Key).Scan(&fingerprint, &revision)
			switch {
			case err == nil && fingerprint == request.Fingerprint:
				return nil
			case err == nil:
				return ErrConflict
			case !errors.Is(err, sql.ErrNoRows):
				return err
			}
		}
		var err error
		revision, err = change(tx)
		if err != nil || request.Key == "" {
			return err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO api_requests(user_id, actor, request_key, fingerprint, revision) VALUES (?, ?, ?, ?, ?)",
			request.UserID, request.Actor, request.Key, request.Fingerprint, revision)
		return err
	})
	return revision, err
}

type contentSnapshot struct {
	Order int             `json:"sortOrder"`
	Body  json.RawMessage `json:"body"`
}

func (u *Universe) ChangeContent(ctx context.Context, request Request, kind ContentKind, id string, expected int64,
	order *int, edit func(json.RawMessage) (json.RawMessage, error),
) (int64, error) {
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		current, rev, err := currentContent(ctx, tx, request.UserID, kind, id)
		if err != nil {
			return 0, err
		}
		if rev != expected {
			return 0, &VersionConflict{Revision: rev}
		}
		next := contentSnapshot{}
		if current != nil {
			next = *current
		}
		if order != nil {
			next.Order = *order
		}
		next.Body, err = edit(next.Body)
		if err != nil {
			return 0, err
		}
		return saveContent(ctx, tx, request, kind, id, current, &next, nil)
	})
}

func currentContent(ctx context.Context, tx *sql.Tx, userID string, kind ContentKind, id string) (*contentSnapshot, int64, error) {
	var current contentSnapshot
	var rev int64
	var body string
	err := tx.QueryRowContext(ctx, `SELECT sort_order, body, revision FROM content_items
		WHERE user_id = ? AND kind = ? AND id = ?`, userID, kind, id).
		Scan(&current.Order, &body, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		err = tx.QueryRowContext(ctx, "SELECT coalesce(max(revision), 0) FROM change_log WHERE user_id = ? AND entity = ? AND entity_id = ?",
			userID, kind, id).Scan(&rev)
		return nil, rev, err
	}
	current.Body = json.RawMessage(body)
	return &current, rev, err
}

func saveContent(ctx context.Context, tx *sql.Tx, request Request, kind ContentKind, id string, before, after *contentSnapshot, restored *int64) (int64, error) {
	if err := validateContentReferences(ctx, tx, request.UserID, kind, id, before, after); err != nil {
		return 0, err
	}
	rev, err := recordMutation(ctx, tx, request, string(kind), id, before, after, after != nil, restored)
	if err != nil {
		return 0, err
	}
	if after == nil {
		_, err = tx.ExecContext(ctx, "DELETE FROM content_items WHERE user_id = ? AND kind = ? AND id = ?", request.UserID, kind, id)
	} else {
		_, err = tx.ExecContext(ctx, `INSERT INTO content_items(user_id,kind,id,sort_order,body,revision)
			VALUES (?,?,?,?,?,?)
			ON CONFLICT(user_id,kind,id) DO UPDATE SET sort_order=excluded.sort_order,body=excluded.body,revision=excluded.revision`,
			request.UserID, kind, id, after.Order, string(after.Body), rev)
	}
	return rev, err
}

func validateContentReferences(ctx context.Context, tx *sql.Tx, userID string, kind ContentKind, id string, before, after *contentSnapshot) error {
	var exists bool
	switch {
	case kind == Phrasebook:
		return preparePhrasebook(ctx, tx, userID, id, after)
	case kind == Event && after != nil:
		var event struct {
			TripID string `json:"tripId"`
		}
		if err := json.Unmarshal(after.Body, &event); err != nil {
			return err
		}
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM content_items
			WHERE user_id = ? AND kind = 'trip' AND id = ?)`, userID, event.TripID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrInvalid
		}
	case kind == Trip && after == nil:
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM content_header_index
			WHERE user_id = ? AND kind = 'event' AND trip_id = ?)`, userID, id).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrConflict
		}
	case kind == Document && before == nil && after != nil:
		var doc struct {
			Manifest struct {
				Path string `json:"path"`
			} `json:"manifest"`
		}
		if err := json.Unmarshal(after.Body, &doc); err != nil {
			return err
		}
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM document_aliases WHERE user_id = ? AND legacy_key = ?
			UNION ALL SELECT 1 FROM content_items WHERE user_id = ? AND kind = 'document'
				AND json_extract(body, '$.manifest.path') = ?)`,
			userID, doc.Manifest.Path, userID, doc.Manifest.Path).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrConflict
		}
	}
	return nil
}

func recordMutation(ctx context.Context, tx *sql.Tx, request Request, kind, id string, before, after any, present bool, restored *int64) (int64, error) {
	op := "delete"
	if present {
		op = "put"
	}
	var revision int64
	err := tx.QueryRowContext(ctx, `INSERT INTO change_log(user_id,entity,entity_id,operation,recorded_at)
		VALUES (?,?,?,?,?) RETURNING revision`, request.UserID, kind, id, op, time.Now().Unix()).Scan(&revision)
	if err != nil {
		return 0, err
	}
	from, err := json.Marshal(before)
	if err != nil {
		return 0, err
	}
	to, err := json.Marshal(after)
	if err != nil {
		return 0, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO api_mutations(revision, user_id, actor, before_value, after_value, restored_revision)
		VALUES (?,?,?,?,?,?)`, revision, request.UserID, request.Actor, string(from), string(to), restored)
	return revision, err
}

type StateSnapshot struct {
	Revision int64           `json:"revision"`
	Values   map[string]bool `json:"values"`
}

const latestStateRevision = "SELECT coalesce(max(revision), 0) FROM change_log WHERE user_id = ? AND entity = 'state'"

func (u *Universe) ReadState(ctx context.Context, userID string) (StateSnapshot, error) {
	var s StateSnapshot
	var raw string
	err := u.db.QueryRowContext(ctx, `SELECT (`+latestStateRevision+`),
		json_group_object(key, value) FROM state_keys WHERE user_id = ?`, userID, userID).
		Scan(&s.Revision, &raw)
	if err != nil {
		return s, err
	}
	var values map[string]int
	if err := json.Unmarshal([]byte(raw), &values); err != nil {
		return s, err
	}
	s.Values = make(map[string]bool, len(values))
	for key, value := range values {
		s.Values[key] = value != 0
	}
	return s, nil
}

func (u *Universe) ChangeState(ctx context.Context, request Request, expected *int64, patch map[string]bool) (int64, error) {
	for key := range patch {
		if !statekey.Valid(key) {
			return 0, ErrInvalid
		}
	}
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		normalized, err := remapMigratedCardFold(ctx, tx, request.UserID, patch)
		if err != nil {
			return 0, err
		}
		payload, err := json.Marshal(normalized)
		if err != nil {
			return 0, err
		}
		return changeStateTx(ctx, tx, request, expected, string(payload))
	})
}

func changeStateTx(ctx context.Context, tx *sql.Tx, request Request, expected *int64, payload string) (int64, error) {
	var previous int64
	if err := tx.QueryRowContext(ctx, latestStateRevision, request.UserID).Scan(&previous); err != nil {
		return 0, err
	}
	if expected != nil && previous != *expected {
		return 0, &VersionConflict{Revision: previous}
	}
	// Apply a queued batch in a bounded number of statements, including on Turso.
	if _, err := tx.ExecContext(ctx, `INSERT INTO change_log(user_id,entity,entity_id,operation,recorded_at)
   SELECT ?, 'state', p.key, 'put', ? FROM json_each(?) p
   LEFT JOIN state_keys s ON s.user_id=? AND s.key=p.key
   WHERE s.key IS NULL OR s.value<>p.value ORDER BY p.key`, request.UserID, time.Now().Unix(), payload, request.UserID); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `WITH patch AS MATERIALIZED (SELECT key, type FROM json_each(?))
   INSERT INTO api_mutations(revision,user_id,actor,before_value,after_value)
   SELECT c.revision, c.user_id, ?, CASE s.value WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE 'null' END, p.type
   FROM change_log c JOIN patch p ON p.key=c.entity_id
   LEFT JOIN state_keys s ON s.user_id=c.user_id AND s.key=c.entity_id
   WHERE c.user_id=? AND c.entity='state' AND c.revision>?`, payload, request.Actor, request.UserID, previous); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `WITH patch AS MATERIALIZED (SELECT key, value FROM json_each(?))
   INSERT INTO state_keys(user_id,key,value,revision)
   SELECT c.user_id,p.key,p.value,c.revision FROM change_log c JOIN patch p ON p.key=c.entity_id
   WHERE c.user_id=? AND c.entity='state' AND c.revision>?
   ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,revision=excluded.revision`, payload, request.UserID, previous); err != nil {
		return 0, err
	}
	if err := checkStateSize(ctx, tx, request.UserID); err != nil {
		return 0, err
	}
	var revision int64
	err := tx.QueryRowContext(ctx, latestStateRevision, request.UserID).Scan(&revision)
	return revision, err
}

func currentStateKey(ctx context.Context, tx *sql.Tx, userID, key string) (*bool, int64, error) {
	var value bool
	var rev int64
	err := tx.QueryRowContext(ctx, "SELECT value, revision FROM state_keys WHERE user_id = ? AND key = ?", userID, key).Scan(&value, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		err = tx.QueryRowContext(ctx, `SELECT coalesce(max(revision), 0) FROM change_log
			WHERE user_id = ? AND entity = 'state' AND entity_id = ?`, userID, key).Scan(&rev)
		return nil, rev, err
	}
	return &value, rev, err
}

func saveStateKey(ctx context.Context, tx *sql.Tx, request Request, id string, before, after *bool, restored *int64) (int64, error) {
	rev, err := recordMutation(ctx, tx, request, "state", id, before, after, after != nil, restored)
	if err != nil {
		return 0, err
	}
	if after == nil {
		_, err = tx.ExecContext(ctx, "DELETE FROM state_keys WHERE user_id = ? AND key = ?", request.UserID, id)
	} else {
		_, err = tx.ExecContext(ctx, `INSERT INTO state_keys(user_id,key,value,revision) VALUES (?,?,?,?)
			ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,revision=excluded.revision`, request.UserID, id, *after, rev)
	}
	return rev, err
}

func checkStateSize(ctx context.Context, tx *sql.Tx, userID string) error {
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM state_keys WHERE user_id = ?", userID).Scan(&count); err != nil {
		return err
	}
	if count > statekey.MaxCount {
		return ErrStateLimit
	}
	return nil
}
