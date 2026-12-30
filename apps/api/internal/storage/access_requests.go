package storage

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type AccessRequest struct {
	Email       string `json:"email"`
	RequestedAt int64  `json:"requestedAt"`
	Provider    string `json:"provider"`
}

type AccessRequestPage struct {
	Items   []AccessRequest `json:"items"`
	Total   int             `json:"total"`
	Limit   int             `json:"limit"`
	Offset  int             `json:"offset"`
	HasMore bool            `json:"hasMore"`
}

func escapeLikePattern(query string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(query)
}

func (u *Universe) RecordAccessRequest(ctx context.Context, email, provider string, now time.Time) error {
	if email == "" || (provider != "email" && provider != "google") {
		return ErrInvalid
	}
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		return recordAccessRequestTx(ctx, tx, email, provider, now)
	})
}

func recordAccessRequestTx(ctx context.Context, tx *sql.Tx, email, provider string, now time.Time) error {
	if email == "" || (provider != "email" && provider != "google") {
		return ErrInvalid
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO auth_access_requests(email, requested_at, provider)
		SELECT ?, ?, ?
		WHERE NOT EXISTS (
			SELECT 1 FROM users WHERE email = ? AND (login_allowed = 1 OR legacy_owner = 1)
		)
		ON CONFLICT(email) DO UPDATE SET
			requested_at = excluded.requested_at,
			provider = excluded.provider`,
		email, now.Unix(), provider, email)
	return err
}

func (u *Universe) DeleteAccessRequest(ctx context.Context, email string) error {
	if email == "" {
		return ErrInvalid
	}
	_, err := u.db.ExecContext(ctx, `DELETE FROM auth_access_requests WHERE email = ?`, email)
	return err
}

func (u *Universe) ListAccessRequests(ctx context.Context, query string, limit, offset int, excludeEmails []string) (AccessRequestPage, error) {
	if limit < 1 || limit > 50 || offset < 0 {
		return AccessRequestPage{}, ErrInvalid
	}
	page := AccessRequestPage{
		Items:  []AccessRequest{},
		Limit:  limit,
		Offset: offset,
	}
	where := []string{
		`NOT EXISTS (SELECT 1 FROM users u WHERE u.email = r.email AND (u.login_allowed = 1 OR u.legacy_owner = 1))`,
	}
	var args []any

	normalizedQuery := strings.ToLower(strings.TrimSpace(query))
	if normalizedQuery != "" {
		where = append(where, `lower(r.email) LIKE ? ESCAPE '\'`)
		args = append(args, "%"+escapeLikePattern(normalizedQuery)+"%")
	}
	if len(excludeEmails) > 0 {
		placeholders := make([]string, 0, len(excludeEmails))
		for _, excluded := range excludeEmails {
			trimmed := strings.ToLower(strings.TrimSpace(excluded))
			if trimmed == "" {
				continue
			}
			placeholders = append(placeholders, "?")
			args = append(args, trimmed)
		}
		if len(placeholders) > 0 {
			where = append(where, `lower(r.email) NOT IN (`+strings.Join(placeholders, ",")+`)`)
		}
	}
	whereClause := " WHERE " + strings.Join(where, " AND ")

	err := u.db.QueryRowContext(ctx, `SELECT count(*) FROM auth_access_requests r`+whereClause, args...).Scan(&page.Total)
	if err != nil {
		return AccessRequestPage{}, err
	}
	if page.Total == 0 || offset >= page.Total {
		return page, nil
	}

	listArgs := append(append([]any{}, args...), limit, offset)
	rows, err := u.db.QueryContext(ctx,
		`SELECT r.email, r.requested_at, r.provider FROM auth_access_requests r`+
			whereClause+` ORDER BY r.requested_at DESC, r.email ASC LIMIT ? OFFSET ?`,
		listArgs...)
	if err != nil {
		return AccessRequestPage{}, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var item AccessRequest
		if err := rows.Scan(&item.Email, &item.RequestedAt, &item.Provider); err != nil {
			return AccessRequestPage{}, err
		}
		page.Items = append(page.Items, item)
	}
	if err := rows.Err(); err != nil {
		return AccessRequestPage{}, err
	}
	page.HasMore = offset+len(page.Items) < page.Total
	return page, nil
}
