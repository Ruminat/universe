package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type LoginAccess struct {
	Email     string `json:"email"`
	ExpiresAt *int64 `json:"expiresAt"`
}

func (u *Universe) LoginAllowlist(ctx context.Context, now time.Time) (_ []LoginAccess, err error) {
	rows, err := u.db.QueryContext(ctx, `SELECT email, NULL FROM users WHERE legacy_owner IS NULL AND login_allowed = 1
		UNION ALL SELECT email, expires_at FROM auth_invites WHERE expires_at > ?
		ORDER BY email`, now.Unix())
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	list := []LoginAccess{}
	for rows.Next() {
		var entry LoginAccess
		if err := rows.Scan(&entry.Email, &entry.ExpiresAt); err != nil {
			return nil, err
		}
		list = append(list, entry)
	}
	return list, rows.Err()
}

func (u *Universe) RevokeEmailAccess(ctx context.Context, email string, now time.Time) error {
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		for _, query := range []string{
			"DELETE FROM auth_invites WHERE email = ?",
			"DELETE FROM auth_email_challenges WHERE email = ?",
		} {
			if _, err := tx.ExecContext(ctx, query, email); err != nil {
				return err
			}
		}
		var id string
		err := tx.QueryRowContext(ctx, `UPDATE users SET login_allowed = 0, revoked_email = email, email = 'revoked:' || id
			WHERE email = ? AND legacy_owner IS NULL AND login_allowed = 1 RETURNING id`, email).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM auth_sessions WHERE user_id = ?", id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO api_agent_audit(agent_id, action, recorded_at)
			SELECT id, 'revoke', ? FROM api_agents WHERE user_id = ? AND revoked_at IS NULL`, now.Unix(), id); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, "UPDATE api_agents SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", now.Unix(), id)
		return err
	})
}
