package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

type HistoryEntry struct {
	Revision         int64  `json:"revision"`
	Operation        string `json:"operation"`
	RecordedAt       int64  `json:"recordedAt"`
	Actor            string `json:"actor"`
	RestoredRevision *int64 `json:"restoredRevision,omitempty"`
}

func (u *Universe) History(ctx context.Context, userID, kind, id string, before, limit int64) (_ []HistoryEntry, err error) {
	rows, err := u.db.QueryContext(ctx, `SELECT c.revision, c.operation, c.recorded_at, coalesce(m.actor, 'baseline'), m.restored_revision
		FROM change_log c LEFT JOIN api_mutations m ON m.user_id = c.user_id AND m.revision = c.revision
		WHERE c.user_id = ? AND c.entity = ? AND c.entity_id = ? AND (? = 0 OR c.revision < ?)
		ORDER BY c.revision DESC LIMIT ?`, userID, kind, id, before, before, limit)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	result := []HistoryEntry{}
	for rows.Next() {
		var entry HistoryEntry
		if err := rows.Scan(&entry.Revision, &entry.Operation, &entry.RecordedAt, &entry.Actor, &entry.RestoredRevision); err != nil {
			return nil, err
		}
		result = append(result, entry)
	}
	return result, rows.Err()
}

// Rollback restores the value after target revision, or the absence before the
// first insertion when target is zero. It always appends a new revision.
func (u *Universe) Rollback(ctx context.Context, request Request, kind, id string, expected, target int64) (int64, error) {
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		if kind == "state" {
			current, rev, err := currentStateKey(ctx, tx, request.UserID, id)
			if err != nil {
				return 0, err
			}
			if rev != expected {
				return 0, &VersionConflict{Revision: rev}
			}
			var previous *bool
			if err := restoreValue(ctx, tx, request.UserID, kind, id, target, &previous); err != nil {
				return 0, err
			}
			revision, err := saveStateKey(ctx, tx, request, id, current, previous, restorationTarget(target))
			if err != nil {
				return 0, err
			}
			return revision, checkStateSize(ctx, tx, request.UserID)
		}
		current, rev, err := currentContent(ctx, tx, request.UserID, ContentKind(kind), id)
		if err != nil {
			return 0, err
		}
		if rev != expected {
			return 0, &VersionConflict{Revision: rev}
		}
		var previous *contentSnapshot
		if err := restoreValue(ctx, tx, request.UserID, kind, id, target, &previous); err != nil {
			return 0, err
		}
		return saveContent(ctx, tx, request, ContentKind(kind), id, current, previous, restorationTarget(target))
	})
}

func restorationTarget(target int64) *int64 {
	if target == 0 {
		return nil
	}
	return &target
}

func restoreValue(ctx context.Context, tx *sql.Tx, userID, kind, id string, target int64, value any) error {
	var raw sql.NullString
	var err error
	if target == 0 {
		err = tx.QueryRowContext(ctx, `SELECT m.before_value
			FROM change_log c LEFT JOIN api_mutations m ON m.user_id=c.user_id AND m.revision=c.revision
			WHERE c.user_id=? AND c.entity=? AND c.entity_id=? ORDER BY c.revision LIMIT 1`, userID, kind, id).Scan(&raw)
		if err == nil && (!raw.Valid || raw.String != "null") {
			return ErrMissing
		}
	} else {
		// The baseline has no stored snapshot. If it was followed by a tracked
		// mutation, that mutation's before-image is the baseline value.
		err = tx.QueryRowContext(ctx, `SELECT coalesce(m.after_value, (
			SELECT a.before_value FROM change_log n LEFT JOIN api_mutations a ON a.user_id=n.user_id AND a.revision=n.revision
			WHERE n.user_id=c.user_id AND n.entity=c.entity AND n.entity_id=c.entity_id AND n.revision>c.revision
			ORDER BY n.revision LIMIT 1))
			FROM change_log c LEFT JOIN api_mutations m ON m.user_id=c.user_id AND m.revision=c.revision
			WHERE c.user_id=? AND c.entity=? AND c.entity_id=? AND c.revision=?`, userID, kind, id, target).Scan(&raw)
	}
	if errors.Is(err, sql.ErrNoRows) || err == nil && !raw.Valid {
		return ErrMissing
	}
	if err != nil {
		return err
	}
	return json.Unmarshal([]byte(raw.String), value)
}
