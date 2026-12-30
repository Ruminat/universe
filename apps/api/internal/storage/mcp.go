package storage

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"time"
)

var ErrScopeDenied = errors.New("MCP scope is not granted")

type Operation struct {
	ID             string
	UserID         string
	PrincipalID    string
	Scope          string
	IdempotencyKey string
	RequestHash    [32]byte
}

type MCP struct {
	db *sql.DB
}

func NewMCP(db *sql.DB) *MCP {
	return &MCP{db: db}
}

// ReserveOperation returns the stored operation ID on a same-request retry.
// It rejects a different request for the same principal, scope and key.
func (m *MCP) ReserveOperation(ctx context.Context, operation Operation) (string, error) {
	var id string
	var denied bool
	err := transact(ctx, m.db, func(tx *sql.Tx) error {
		now := time.Now().Unix()
		result, err := tx.ExecContext(ctx, `
			INSERT INTO operations(id, user_id, principal_id, scope, idempotency_key, request_hash, status, created_at)
			SELECT ?, ?, ?, ?, ?, ?, 'pending', ?
			WHERE ? <> '' OR EXISTS (SELECT 1 FROM grants WHERE principal_id = ? AND scope = ? AND revoked_at IS NULL)
			ON CONFLICT(user_id, principal_id, scope, idempotency_key) DO NOTHING`,
			operation.ID, operation.UserID, operation.PrincipalID, operation.Scope, operation.IdempotencyKey, operation.RequestHash[:], now,
			operation.UserID, operation.PrincipalID, operation.Scope)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if count == 1 {
			id = operation.ID
			_, err = tx.ExecContext(ctx, `
				INSERT INTO audit_log(operation_id, user_id, principal_id, scope, outcome, recorded_at)
				VALUES (?, ?, ?, ?, 'allowed', ?)`, id, operation.UserID, operation.PrincipalID, operation.Scope, now)
			return err
		}
		var hash []byte
		err = tx.QueryRowContext(ctx, `
			SELECT o.id, o.request_hash
			FROM operations o
			WHERE o.user_id = ? AND o.principal_id = ? AND o.scope = ? AND o.idempotency_key = ?
			AND (o.user_id <> '' OR EXISTS (SELECT 1 FROM grants g
				WHERE g.principal_id = o.principal_id AND g.scope = o.scope AND g.revoked_at IS NULL))`,
			operation.UserID, operation.PrincipalID, operation.Scope, operation.IdempotencyKey).Scan(&id, &hash)
		if errors.Is(err, sql.ErrNoRows) {
			denied = true
			_, err = tx.ExecContext(ctx, `
				INSERT INTO audit_log(user_id, principal_id, scope, outcome, recorded_at) VALUES (?, ?, ?, 'denied', ?)`,
				operation.UserID, operation.PrincipalID, operation.Scope, now)
			return err
		}
		if err == nil && !bytes.Equal(hash, operation.RequestHash[:]) {
			return ErrConflict
		}
		return err
	})
	if err != nil {
		return "", err
	}
	if denied {
		return "", ErrScopeDenied
	}
	return id, nil
}
