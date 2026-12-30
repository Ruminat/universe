package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"time"
)

type MCPPrincipal struct {
	TravelReadOnly bool
	ID             string
	UserID         string
	Scopes         []string
}

func (m *MCP) Issue(ctx context.Context, principal MCPPrincipal, token string, expiry time.Time) error {
	hash := sha256.Sum256([]byte(token))
	return transact(ctx, m.db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "INSERT INTO mcp_credentials (principal_id, token_hash, expires_at) VALUES (?, ?, ?)", principal.ID, hash[:], expiry.Unix()); err != nil {
			return err
		}
		for _, scope := range principal.Scopes {
			if _, err := tx.ExecContext(ctx, "INSERT INTO grants (principal_id, scope, granted_at) VALUES (?, ?, ?)", principal.ID, scope, time.Now().Unix()); err != nil {
				return err
			}
		}
		return nil
	})
}

func (m *MCP) Authenticate(ctx context.Context, token string) (_ MCPPrincipal, err error) {
	var principal MCPPrincipal
	hash := sha256.Sum256([]byte(token))
	rows, err := m.db.QueryContext(ctx, `
		SELECT c.principal_id, g.scope FROM mcp_credentials c
		JOIN grants g ON g.principal_id = c.principal_id
		WHERE c.token_hash = ? AND c.revoked_at IS NULL AND c.expires_at > ? AND g.revoked_at IS NULL
		ORDER BY g.scope`, hash[:], time.Now().Unix())
	if err != nil {
		return principal, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var scope string
		if err := rows.Scan(&principal.ID, &scope); err != nil {
			return principal, err
		}
		principal.Scopes = append(principal.Scopes, scope)
	}
	if err := rows.Err(); err != nil {
		return principal, err
	}
	if principal.ID == "" {
		return principal, ErrRevoked
	}
	return principal, nil
}

func (m *MCP) Revoke(ctx context.Context, id string) error {
	return transact(ctx, m.db, func(tx *sql.Tx) error {
		now := time.Now().Unix()
		if _, err := tx.ExecContext(ctx, "UPDATE mcp_credentials SET revoked_at = ? WHERE principal_id = ? AND revoked_at IS NULL", now, id); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "UPDATE grants SET revoked_at = ? WHERE principal_id = ? AND revoked_at IS NULL", now, id)
		return err
	})
}

func (m *MCP) Audit(ctx context.Context, principal MCPPrincipal, scope, outcome string) error {
	_, err := m.db.ExecContext(ctx, `
		INSERT INTO audit_log (user_id, principal_id, scope, outcome, recorded_at) VALUES (?, ?, ?, ?, ?)`,
		principal.UserID, principal.ID, scope, outcome, time.Now().Unix())
	return err
}

func (m *MCP) OperationRevision(ctx context.Context, userID, id string) (int64, error) {
	var revision int64
	err := m.db.QueryRowContext(ctx, "SELECT coalesce(result_revision, 0) FROM operations WHERE user_id = ? AND id = ?", userID, id).Scan(&revision)
	return revision, err
}

func (m *MCP) FinishOperation(ctx context.Context, userID, id string, revision int64) error {
	return transact(ctx, m.db, func(tx *sql.Tx) error {
		status, outcome := "failed", "failed"
		if revision > 0 {
			status, outcome = "succeeded", "succeeded"
		}
		result, err := tx.ExecContext(ctx, `
			UPDATE operations SET status = ?, result_revision = nullif(?, 0)
			WHERE user_id = ? AND id = ? AND status != 'succeeded' AND status != ?`, status, revision, userID, id, status)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		if err != nil || count == 0 {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO audit_log (user_id, operation_id, principal_id, scope, outcome, recorded_at)
			SELECT user_id, id, principal_id, scope, ?, ? FROM operations WHERE user_id = ? AND id = ?`,
			outcome, time.Now().Unix(), userID, id)
		return err
	})
}
