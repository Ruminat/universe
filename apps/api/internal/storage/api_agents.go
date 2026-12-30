package storage

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

const (
	TravelReadScope   = "read:travel"
	UniverseReadScope = "read:universe"
)

type Agent struct {
	TravelReadOnly bool     `json:"travelReadOnly,omitempty"`
	ID             string   `json:"id"`
	UserID         string   `json:"userId"`
	Scopes         []string `json:"scopes"`
	ExpiresAt      int64    `json:"expiresAt"`
}

func (u *Universe) GrantAgent(ctx context.Context, proposed Agent, audience, token string, request Request) (Agent, error) {
	return u.grantAgent(ctx, proposed, audience, token, "", request)
}

func (u *Universe) GrantBrowserAgent(ctx context.Context, proposed Agent, token, refreshToken string, request Request) (Agent, error) {
	return u.grantAgent(ctx, proposed, "mcp", token, refreshToken, request)
}

func (u *Universe) grantAgent(ctx context.Context, proposed Agent, audience, token, refreshToken string, request Request) (Agent, error) {
	scopes, err := json.Marshal(proposed.Scopes)
	if err != nil {
		return Agent{}, err
	}
	hash := sha256.Sum256([]byte(token))
	agent := proposed
	agent.UserID = request.UserID
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, `INSERT INTO api_agents(id, user_id, audience, token_hash, scopes, expires_at, grant_key, grant_fingerprint)
    SELECT ?, uid.id, ?, ?, ?, ?, ?, ? FROM users uid WHERE uid.id = ? AND uid.login_allowed = 1
    ON CONFLICT(user_id, audience, grant_key) DO NOTHING`,
			proposed.ID, audience, hash[:], string(scopes), proposed.ExpiresAt, request.Key, request.Fingerprint, request.UserID)
		err = expectChange(result, err)
		if errors.Is(err, ErrConflict) {
			var storedHash []byte
			var fingerprint string
			var revoked sql.NullInt64
			err := tx.QueryRowContext(ctx, `SELECT id, token_hash, expires_at, revoked_at, grant_fingerprint FROM api_agents
				WHERE user_id=? AND audience=? AND grant_key=?`, request.UserID, audience, request.Key).
				Scan(&agent.ID, &storedHash, &agent.ExpiresAt, &revoked, &fingerprint)
			if errors.Is(err, sql.ErrNoRows) {
				return ErrRevoked
			}
			if err != nil {
				return err
			}
			if revoked.Valid || agent.ExpiresAt <= time.Now().Unix() || fingerprint != request.Fingerprint ||
				subtle.ConstantTimeCompare(storedHash, hash[:]) != 1 {
				return ErrConflict
			}
			return nil
		}
		if err != nil {
			return err
		}
		if refreshToken != "" {
			hash := sha256.Sum256([]byte(refreshToken))
			if _, err := tx.ExecContext(ctx, "INSERT INTO oauth_agent_refresh(agent_id, current_hash) VALUES (?, ?)", agent.ID, hash[:]); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO api_agent_audit(agent_id, action, recorded_at) VALUES (?, 'grant', ?)", agent.ID, time.Now().Unix())
		return err
	})
	return agent, err
}

func (u *Universe) RevokeAgent(ctx context.Context, userID, id string) error {
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		return revokeAgent(ctx, tx, userID, id, time.Now().Unix())
	})
}

func revokeAgent(ctx context.Context, tx *sql.Tx, userID, id string, now int64) error {
	result, err := tx.ExecContext(ctx, "UPDATE api_agents SET revoked_at=? WHERE user_id=? AND id=? AND revoked_at IS NULL", now, userID, id)
	if err := expectChange(result, err); err != nil && !errors.Is(err, ErrConflict) {
		return err
	} else if errors.Is(err, ErrConflict) {
		return nil
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO api_agent_audit(agent_id, action, recorded_at) VALUES (?, 'revoke', ?)", id, now)
	return err
}

func (u *Universe) AuthenticateAgent(ctx context.Context, token, audience string) (Agent, error) {
	hash := sha256.Sum256([]byte(token))
	return u.readActiveAgent(ctx, "token_hash=?", hash[:], audience)
}

func (u *Universe) DelegatedAgent(ctx context.Context, id string) (Agent, error) {
	return u.readActiveAgent(ctx, "id=?", id, "mcp")
}

func (u *Universe) readActiveAgent(ctx context.Context, lookup string, value any, audience string) (Agent, error) {
	var agent Agent
	var scopes string
	// Browser grants store the consented OAuth profile in grant_fingerprint.
	// Direct grants store the request digest and retain their original tool list.
	err := u.db.QueryRowContext(ctx, `SELECT id, user_id, scopes, expires_at, grant_fingerprint = ? FROM api_agents
		WHERE `+lookup+` AND audience=? AND revoked_at IS NULL AND expires_at>?`, TravelReadScope, value, audience, time.Now().Unix()).
		Scan(&agent.ID, &agent.UserID, &scopes, &agent.ExpiresAt, &agent.TravelReadOnly)
	if errors.Is(err, sql.ErrNoRows) {
		return agent, ErrRevoked
	}
	if err != nil {
		return agent, err
	}
	return agent, json.Unmarshal([]byte(scopes), &agent.Scopes)
}

func (u *Universe) AuditAgent(ctx context.Context, userID, id, action string) error {
	result, err := u.db.ExecContext(ctx, `INSERT INTO api_agent_audit(agent_id, action, recorded_at)
		SELECT id, ?, ? FROM api_agents WHERE user_id=? AND id=? AND revoked_at IS NULL AND expires_at>?`,
		action, time.Now().Unix(), userID, id, time.Now().Unix())
	if err := expectChange(result, err); errors.Is(err, ErrConflict) {
		return ErrRevoked
	} else {
		return err
	}
}

func activeAgent(ctx context.Context, tx *sql.Tx, userID, id string) error {
	var found int
	err := tx.QueryRowContext(ctx, "SELECT 1 FROM api_agents WHERE user_id=? AND id=? AND revoked_at IS NULL AND expires_at>?",
		userID, id, time.Now().Unix()).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrRevoked
	}
	return err
}

type BrowserAgentGrant struct {
	ID        string `json:"id"`
	ExpiresAt int64  `json:"expiresAt"`
	Scope     string `json:"scope"`
}

const activeBrowserGrantsFrom = ` FROM api_agents a
    LEFT JOIN oauth_agent_refresh r ON r.agent_id=a.id
    WHERE a.user_id=? AND a.audience='mcp' AND a.revoked_at IS NULL
    AND ((a.grant_fingerprint=? AND a.expires_at>?) OR (r.agent_id IS NOT NULL AND `

const activeAllBrowserGrantsFrom = activeBrowserGrantsFrom + "a.grant_fingerprint IN (?, ?, ?)))"

func (u *Universe) BrowserAgentGrants(ctx context.Context, userID, sortScope, fullScope, travelScope string) (_ []BrowserAgentGrant, err error) {
	rows, err := u.db.QueryContext(ctx, "SELECT a.id, a.expires_at, a.grant_fingerprint"+activeAllBrowserGrantsFrom+
		" ORDER BY a.expires_at DESC, a.id", userID, sortScope, time.Now().Unix(), fullScope, travelScope, UniverseReadScope)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	grants := []BrowserAgentGrant{}
	for rows.Next() {
		var a BrowserAgentGrant
		if err := rows.Scan(&a.ID, &a.ExpiresAt, &a.Scope); err != nil {
			return nil, err
		}
		grants = append(grants, a)
	}
	return grants, rows.Err()
}

func (u *Universe) RevokeBrowserAgentGrants(ctx context.Context, userID, sortScope, fullScope, travelScope string) error {
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		now := time.Now().Unix()
		if _, err := tx.ExecContext(ctx, "INSERT INTO api_agent_audit(agent_id, action, recorded_at) SELECT a.id, 'revoke', ?"+activeAllBrowserGrantsFrom,
			now, userID, sortScope, now, fullScope, travelScope, UniverseReadScope); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "UPDATE api_agents SET revoked_at=? WHERE id IN (SELECT a.id"+activeAllBrowserGrantsFrom+")",
			now, userID, sortScope, now, fullScope, travelScope, UniverseReadScope)
		return err
	})
}
