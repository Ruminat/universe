package storage

import (
	"context"
	"database/sql"
	"errors"
	"maps"
)

const retiredVaultFoldKey = "secrets"

func remapMigratedCardFold(ctx context.Context, tx *sql.Tx, userID string, patch map[string]bool) (map[string]bool, error) {
	value, queued := patch[retiredVaultFoldKey]
	if !queued {
		return patch, nil
	}
	var id string
	var active bool
	err := tx.QueryRowContext(ctx, `SELECT a.card_id, c.id IS NOT NULL FROM private_card_aliases a
		LEFT JOIN private_cards c ON c.user_id=a.user_id AND c.id=a.card_id
		WHERE a.user_id=?`, userID).Scan(&id, &active)
	if errors.Is(err, sql.ErrNoRows) {
		return patch, nil
	}
	if err != nil {
		return nil, err
	}
	normalized := maps.Clone(patch)
	delete(normalized, retiredVaultFoldKey)
	if _, explicit := normalized[id]; active && !explicit {
		normalized[id] = value
	}
	return normalized, nil
}

// An older client may already have flushed its queue to the obsolete key.
// Repair only revisions newer than the current card's state.
func recoverMigratedCardFolds(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `SELECT old.user_id, a.card_id, old.value, old.revision, c.id IS NOT NULL
		FROM state_keys old JOIN private_card_aliases a ON a.user_id=old.user_id
		LEFT JOIN private_cards c ON c.user_id=a.user_id AND c.id=a.card_id
		WHERE old.key=?`, retiredVaultFoldKey)
	if err != nil {
		return err
	}
	type fold struct {
		userID, id    string
		value, active bool
		revision      int64
	}
	var stale []fold
	for rows.Next() {
		var item fold
		if err := rows.Scan(&item.userID, &item.id, &item.value, &item.revision, &item.active); err != nil {
			return errors.Join(err, rows.Close())
		}
		stale = append(stale, item)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, item := range stale {
		request := Request{UserID: item.userID, Actor: "vault-fold-repair"}
		if item.active {
			before, revision, err := currentStateKey(ctx, tx, item.userID, item.id)
			if err != nil {
				return err
			}
			if item.revision > revision {
				if _, err := saveStateKey(ctx, tx, request, item.id, before, &item.value, nil); err != nil {
					return err
				}
			}
		}
		if _, err := saveStateKey(ctx, tx, request, retiredVaultFoldKey, &item.value, nil, nil); err != nil {
			return err
		}
	}
	return nil
}
