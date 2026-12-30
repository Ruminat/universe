package storage

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"time"
)

// BrowserRefreshGrant returns the scope and grant key for an active browser
// refresh grant, even after the access token expires. Rotation checks both again
// inside its transaction.
func (u *Universe) BrowserRefreshGrant(ctx context.Context, id string) (string, string, error) {
	var scope, grantKey string
	err := u.db.QueryRowContext(ctx, `SELECT a.grant_fingerprint, COALESCE(a.grant_key, '') FROM api_agents a JOIN oauth_agent_refresh r ON r.agent_id=a.id
        WHERE a.id=? AND a.audience='mcp' AND a.revoked_at IS NULL`, id).Scan(&scope, &grantKey)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", ErrRevoked
	}
	return scope, grantKey, err
}

// RotateBrowserAgent keeps the grant ID and scopes while replacing both credentials.
// Only the caller can derive the same replacement tokens from the previous refresh token.
// When expectedGrantKey is non-empty, rotation requires the grant's stored key to match.
func (u *Universe) RotateBrowserAgent(ctx context.Context, id, scope, expectedGrantKey, presented, refresh, access string, now, expiry time.Time) (int64, error) {
	presentedHash := sha256.Sum256([]byte(presented))
	refreshHash := sha256.Sum256([]byte(refresh))
	accessHash := sha256.Sum256([]byte(access))
	var expiresAt int64
	var revoked bool
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, `UPDATE oauth_agent_refresh
			SET previous_hash=current_hash, current_hash=?, rotated_at=?
			WHERE agent_id=? AND current_hash=? AND EXISTS (
				SELECT 1 FROM api_agents WHERE id=? AND audience='mcp' AND grant_fingerprint=? AND (?='' OR grant_key=?) AND revoked_at IS NULL
			)`, refreshHash[:], now.Unix(), id, presentedHash[:], id, scope, expectedGrantKey, expectedGrantKey)
		err = expectChange(result, err)
		if err == nil {
			expiresAt = expiry.Unix()
			_, err = tx.ExecContext(ctx, "UPDATE api_agents SET token_hash=?, expires_at=? WHERE id=?", accessHash[:], expiresAt, id)
			return err
		}
		if !errors.Is(err, ErrConflict) {
			return err
		}
		var userID string
		var current, previous []byte
		var rotatedAt int64
		err = tx.QueryRowContext(ctx, `SELECT a.user_id, a.expires_at, r.current_hash, r.previous_hash, r.rotated_at
			FROM oauth_agent_refresh r JOIN api_agents a ON a.id=r.agent_id
			WHERE a.id=? AND a.audience='mcp' AND a.grant_fingerprint=? AND (?='' OR a.grant_key=?) AND a.revoked_at IS NULL`,
			id, scope, expectedGrantKey, expectedGrantKey).
			Scan(&userID, &expiresAt, &current, &previous, &rotatedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrRevoked
		}
		if err != nil {
			return err
		}
		// Allow a bounded retry after a lost response, including an ambiguous commit.
		if subtle.ConstantTimeCompare(previous, presentedHash[:]) == 1 &&
			subtle.ConstantTimeCompare(current, refreshHash[:]) == 1 &&
			now.Unix()-rotatedAt < 30 {
			return nil
		}
		revoked = true
		return revokeAgent(ctx, tx, userID, id, now.Unix())
	})
	if err == nil && revoked {
		err = ErrRevoked
	}
	return expiresAt, err
}
