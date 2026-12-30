package storage

import (
	"context"
	"crypto/hmac"
	"database/sql"
	"errors"
	"strings"
	"time"
)

var ErrSessionLimit = errors.New("too many active sessions")

const (
	emailDeliveryPending = "pending:"
	emailDeliveryFailed  = "failed:"
)

type EmailDelivery struct {
	ChallengeID string
	Started     bool
}

type EmailVerifyResult struct {
	Verified       bool
	InviteRequired bool
	Email          string
}

func (u *Universe) InviteEmail(ctx context.Context, email string, now time.Time, expires time.Time) (time.Time, error) {
	var expiry int64
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `INSERT INTO auth_invites(email, expires_at)
			SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ? AND login_allowed = 1)
			ON CONFLICT(email) DO UPDATE SET expires_at =
				CASE WHEN auth_invites.expires_at <= ? THEN excluded.expires_at ELSE auth_invites.expires_at END
			RETURNING expires_at`, email, expires.Unix(), email, now.Unix()).Scan(&expiry)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM auth_access_requests WHERE email = ?`, email)
		return err
	})
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(expiry, 0).UTC(), nil
}

// BeginEmailLogin reserves delivery and invalidates the previous code atomically.
// The code is usable as soon as the reservation commits, even if the
// response from the email provider is lost.
func (u *Universe) BeginEmailLogin(ctx context.Context, email string, code LoginChallenge, now time.Time, invites, admin bool) (EmailDelivery, error) {
	hash, err := decodeHash(code.Hash)
	if err != nil {
		return EmailDelivery{}, err
	}
	delivery := EmailDelivery{ChallengeID: code.ID}
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		hourAgo := now.Add(-time.Hour).Unix()
		minuteAgo := now.Add(-time.Minute).Unix()
		result, err := tx.ExecContext(ctx, `WITH recipient AS (
			SELECT coalesce(legacy_owner, 0) AS owner FROM users WHERE email = ? AND login_allowed = 1
			UNION ALL
			SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ? AND login_allowed = 1)
				AND (? OR ?)
		), recent AS (
			SELECT sent_at FROM auth_email_sends WHERE email = ? AND sent_at > ?
			UNION ALL
			SELECT s.sent_at FROM auth_send_times s, recipient r WHERE r.owner = 1 AND s.sent_at > ?
		)
		INSERT INTO auth_email_sends(email, owner, sent_at)
		SELECT ?, owner, ? FROM recipient
		WHERE (SELECT count(*) FROM recent) < 10 AND NOT EXISTS (SELECT 1 FROM recent WHERE sent_at > ?)
			AND (owner = 1 OR (SELECT count(*) FROM auth_email_sends WHERE owner = 0 AND sent_at > ?) < 60)`,
			email, email, admin, invites, email, hourAgo, hourAgo, email, now.Unix(), minuteAgo, hourAgo)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if count == 0 {
			var id string
			err := tx.QueryRowContext(ctx, `SELECT challenge_id FROM auth_email_challenges
				WHERE email = ? AND expires_at > ? AND attempts < 5`, email, now.Unix()).Scan(&id)
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			if err != nil {
				return err
			}
			if !strings.HasPrefix(id, emailDeliveryFailed) {
				delivery.ChallengeID = strings.TrimPrefix(id, emailDeliveryPending)
			}
			return nil
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM auth_email_sends WHERE sent_at <= ?`, hourAgo); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM auth_email_challenges WHERE expires_at <= ?`, now.Unix()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM auth_invites WHERE expires_at <= ?`, now.Unix()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM auth_challenge
			WHERE EXISTS (SELECT 1 FROM users WHERE email = ? AND legacy_owner = 1)`, email); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO auth_email_challenges(email, challenge_id, code_hash, expires_at)
			VALUES (?, ?, ?, min(?, coalesce((SELECT expires_at FROM auth_invites WHERE email = ?), ?)))
			ON CONFLICT(email) DO UPDATE SET challenge_id = excluded.challenge_id,
				code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`,
			email, code.ID, hash, code.Expires.Unix(), email, code.Expires.Unix())
		delivery.Started = err == nil
		return err
	})
	return delivery, err
}

func (u *Universe) VerifyEmailLogin(ctx context.Context, challengeID, digest, newID, tokenHash string, now time.Time, expires time.Time, invites bool, isAdmin func(string) bool) (EmailVerifyResult, error) {
	if strings.HasPrefix(challengeID, emailDeliveryPending) || strings.HasPrefix(challengeID, emailDeliveryFailed) {
		return EmailVerifyResult{}, nil
	}
	expected, err := decodeHash(digest)
	if err != nil {
		return EmailVerifyResult{}, err
	}
	token, err := decodeHash(tokenHash)
	if err != nil {
		return EmailVerifyResult{}, err
	}
	var outcome EmailVerifyResult
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		var email string
		var hash []byte
		// Take the write lock before reading or comparing the code so another
		// process cannot consume it or bypass the attempt limit in parallel.
		err := tx.QueryRowContext(ctx, `UPDATE auth_email_challenges SET attempts = attempts + 1
			WHERE challenge_id IN (?, ?) AND expires_at > ? AND attempts < 5
			RETURNING email, code_hash`, challengeID, emailDeliveryPending+challengeID, now.Unix()).Scan(&email, &hash)
		legacy := errors.Is(err, sql.ErrNoRows)
		if legacy {
			err = tx.QueryRowContext(ctx, `UPDATE auth_challenge SET attempts = attempts + 1
				WHERE challenge_id = ? AND (expires_at, expires_nanos) > (?, ?) AND attempts < 5
				RETURNING (SELECT email FROM users WHERE legacy_owner = 1), code_hash`,
				challengeID, now.Unix(), now.Nanosecond()).Scan(&email, &hash)
		}
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil || !hmac.Equal(hash, expected) {
			return err
		}
		ok, err := completeVerifiedEmailTx(ctx, tx, email, newID, token, now, expires, legacy, invites, isAdmin)
		if err != nil {
			return err
		}
		if !ok {
			if !legacy && invites {
				if _, err := tx.ExecContext(ctx, `DELETE FROM auth_email_challenges WHERE challenge_id IN (?, ?)`, challengeID, emailDeliveryPending+challengeID); err != nil {
					return err
				}
				if err := recordAccessRequestTx(ctx, tx, email, "email", now); err != nil {
					return err
				}
				outcome = EmailVerifyResult{InviteRequired: true, Email: email}
			}
			return nil
		}
		if legacy {
			_, err = tx.ExecContext(ctx, `DELETE FROM auth_challenge WHERE challenge_id = ?`, challengeID)
		} else {
			_, err = tx.ExecContext(ctx, `DELETE FROM auth_email_challenges WHERE challenge_id IN (?, ?)`, challengeID, emailDeliveryPending+challengeID)
		}
		if err == nil {
			outcome = EmailVerifyResult{Verified: true, Email: email}
		}
		return err
	})
	return outcome, err
}

// CompleteVerifiedEmailLogin authorizes an already verified email address
// (for example, from Google OAuth) using the exact same rules as email-code login.
func (u *Universe) CompleteVerifiedEmailLogin(ctx context.Context, email, newID, tokenHash string, now time.Time, expires time.Time, invites bool, isAdmin func(string) bool) (bool, error) {
	token, err := decodeHash(tokenHash)
	if err != nil {
		return false, err
	}
	verified := false
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		ok, err := completeVerifiedEmailTx(ctx, tx, email, newID, token, now, expires, false, invites, isAdmin)
		if err != nil {
			return err
		}
		verified = ok
		return nil
	})
	return verified, err
}

func completeVerifiedEmailTx(ctx context.Context, tx *sql.Tx, email, newID string, token []byte, now, expires time.Time, legacy, invites bool, isAdmin func(string) bool) (bool, error) {
	var id string
	err := tx.QueryRowContext(ctx, `SELECT id FROM users WHERE email = ? AND login_allowed = 1`, email).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) && !legacy && (invites || isAdmin(email)) {
		err = tx.QueryRowContext(ctx, `INSERT INTO users(id, email)
			SELECT ?, ? WHERE ? OR EXISTS (SELECT 1 FROM auth_invites WHERE email = ? AND expires_at > ?)
			ON CONFLICT(coalesce(revoked_email, email)) DO UPDATE SET
				email = excluded.email, revoked_email = NULL, login_allowed = 1
			RETURNING id`, newID, email, isAdmin(email), email, now.Unix()).Scan(&id)
		if err == nil {
			_, err = tx.ExecContext(ctx, `DELETE FROM auth_invites WHERE email = ?`, email)
		}
	}
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := issueEmailSession(ctx, tx, id, token, now, expires); err != nil {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM auth_access_requests WHERE email = ?`, email); err != nil {
		return false, err
	}
	return true, nil
}

func issueEmailSession(ctx context.Context, tx *sql.Tx, id string, token []byte, now, expires time.Time) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM auth_sessions
		WHERE user_id = ? AND (expires_at, expires_nanos) <= (?, ?)`, id, now.Unix(), now.Nanosecond()); err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `INSERT INTO auth_sessions(token_hash, user_id, expires_at, expires_nanos)
		SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM auth_sessions WHERE user_id = ?) < 100`,
		token, id, expires.Unix(), expires.Nanosecond(), id)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err == nil && count == 0 {
		return ErrSessionLimit
	}
	return err
}

func (u *Universe) RevokeSessions(ctx context.Context, hexHash string, now time.Time, all bool) (bool, error) {
	hash, err := decodeHash(hexHash)
	if err != nil {
		return false, err
	}
	revoked := false
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		var id string
		err := tx.QueryRowContext(ctx, `DELETE FROM auth_sessions
			WHERE token_hash = ? AND (expires_at, expires_nanos) > (?, ?)
			RETURNING user_id`, hash, now.Unix(), now.Nanosecond()).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if all {
			if _, err := tx.ExecContext(ctx, `DELETE FROM auth_sessions WHERE user_id = ?`, id); err != nil {
				return err
			}
		}
		revoked = true
		return nil
	})
	return revoked, err
}
