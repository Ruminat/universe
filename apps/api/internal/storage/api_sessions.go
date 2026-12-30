package storage

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"time"
)

const legacyOwnerID = "(SELECT id FROM users WHERE legacy_owner = 1)"

// BindLegacyOwner claims the account reserved by the migration. A different
// configured address cannot take over an already bound database.
func (u *Universe) BindLegacyOwner(ctx context.Context, email string) (string, error) {
	var id string
	err := u.db.QueryRowContext(ctx, `UPDATE users SET email = ?
		WHERE legacy_owner = 1 AND (email IS NULL OR email = ?) RETURNING id`, email, email).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrConflict
	}
	return id, err
}

func readAuthRows(ctx context.Context, tx *sql.Tx, state *AuthState) error {
	state.Sessions = map[string]time.Time{}
	for _, group := range []struct {
		label, query string
		scan         func(*sql.Rows) error
	}{
		{"sessions", "SELECT token_hash, expires_at, expires_nanos FROM auth_sessions WHERE user_id = " + legacyOwnerID, func(row *sql.Rows) error {
			var hash []byte
			var seconds, nanos int64
			if err := row.Scan(&hash, &seconds, &nanos); err != nil {
				return err
			}
			state.Sessions[hex.EncodeToString(hash)] = time.Unix(seconds, nanos).UTC()
			return nil
		}},
		{"challenge", "SELECT challenge_id, code_hash, expires_at, attempts, expires_nanos FROM auth_challenge", func(row *sql.Rows) error {
			var hash []byte
			var seconds, nanos int64
			challenge := &state.Challenge
			if err := row.Scan(&challenge.ID, &hash, &seconds, &challenge.Attempts, &nanos); err != nil {
				return err
			}
			challenge.Hash, challenge.Expires = hex.EncodeToString(hash), time.Unix(seconds, nanos).UTC()
			return nil
		}},
		{"send history", "SELECT sent_at, sent_nanos FROM auth_send_times ORDER BY id", func(row *sql.Rows) error {
			var seconds, nanos int64
			if err := row.Scan(&seconds, &nanos); err != nil {
				return err
			}
			state.Sends = append(state.Sends, time.Unix(seconds, nanos).UTC())
			return nil
		}},
	} {
		if err := scanImportRows(ctx, tx, group.query, group.scan); err != nil {
			return err
		}
	}
	return nil
}

func (u *Universe) SessionUserID(ctx context.Context, hexHash string, now time.Time) (string, error) {
	account, err := u.SessionAccount(ctx, hexHash, now)
	return account.UserID, err
}

type SessionAccount struct {
	UserID string
	Email  string
}

func (u *Universe) SessionAccount(ctx context.Context, hexHash string, now time.Time) (SessionAccount, error) {
	hash, err := decodeHash(hexHash)
	if err != nil {
		return SessionAccount{}, err
	}
	var account SessionAccount
	var seconds, nanos int64
	err = retryTursoRead(ctx, func(ctx context.Context) error {
		return u.db.QueryRowContext(ctx, `SELECT s.user_id, u.email, s.expires_at, s.expires_nanos
			FROM auth_sessions s JOIN users u ON u.id = s.user_id
			WHERE s.token_hash = ? AND u.email IS NOT NULL AND u.login_allowed = 1`, hash).Scan(&account.UserID, &account.Email, &seconds, &nanos)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return SessionAccount{}, nil
	}
	if err != nil || !time.Unix(seconds, nanos).After(now) {
		return SessionAccount{}, err
	}
	return account, nil
}

func (u *Universe) ReadAuth(ctx context.Context) (AuthState, int64, error) {
	var state AuthState
	var revision int64
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(revision),0) FROM change_log
			WHERE user_id = `+legacyOwnerID+` AND entity='auth'`).Scan(&revision); err != nil {
			return err
		}
		return readAuthRows(ctx, tx, &state)
	})
	return state, revision, err
}

func (u *Universe) SaveAuth(ctx context.Context, state AuthState, expected int64) error {
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		revision, err := recordChange(ctx, tx, "auth", "singleton")
		if err != nil {
			return err
		}
		var previous int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(revision),0) FROM change_log
			WHERE user_id = `+legacyOwnerID+` AND entity='auth' AND revision<?`, revision).Scan(&previous); err != nil {
			return err
		}
		if previous != expected {
			return ErrConflict
		}
		return replaceAuth(ctx, tx, state)
	})
}
