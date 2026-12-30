package storage

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type SpaceSection struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	SortOrder int    `json:"sortOrder"`
	Revision  int64  `json:"revision"`
	UpdatedAt int64  `json:"updatedAt"`
}

type SpaceSectionInput struct {
	ID        string `json:"id,omitempty"`
	Title     string `json:"title"`
	SortOrder *int   `json:"sortOrder,omitempty"`
}

func (u *Universe) ListSpaceSections(ctx context.Context, userID string) ([]SpaceSection, error) {
	var out []SpaceSection
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		var err error
		out, err = listSpaceSections(ctx, u.db, userID)
		return err
	})
	return out, err
}

func listSpaceSections(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, userID string,
) (_ []SpaceSection, err error) {
	rows, err := q.QueryContext(ctx,
		`SELECT id, title, sort_order, revision, updated_at
		 FROM space_sections
		 WHERE user_id = ?
		 ORDER BY sort_order, id`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	sections := make([]SpaceSection, 0)
	for rows.Next() {
		var s SpaceSection
		if err := rows.Scan(&s.ID, &s.Title, &s.SortOrder, &s.Revision, &s.UpdatedAt); err != nil {
			return nil, err
		}
		sections = append(sections, s)
	}
	return sections, rows.Err()
}

func (u *Universe) UpsertSpaceSection(ctx context.Context, userID string, input SpaceSectionInput) (SpaceSection, error) {
	title, err := normalizeSpaceTitle(input.Title)
	if err != nil {
		return SpaceSection{}, err
	}
	explicitID := strings.TrimSpace(input.ID)
	if explicitID != "" && !ValidSpaceID(explicitID) {
		return SpaceSection{}, ErrInvalid
	}
	now := time.Now().Unix()
	var result SpaceSection
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		id := explicitID
		if id == "" {
			var err error
			id, err = nextAvailableSpaceID(ctx, tx, "space_sections", userID, SlugifySpaceID(title, "section"))
			if err != nil {
				return err
			}
		}
		var currentOrder int
		var currentRev int64
		exists := true
		err := tx.QueryRowContext(ctx,
			`SELECT sort_order, revision FROM space_sections WHERE user_id = ? AND id = ?`,
			userID, id).Scan(&currentOrder, &currentRev)
		if errors.Is(err, sql.ErrNoRows) {
			exists = false
		} else if err != nil {
			return err
		}
		sortOrder := currentOrder
		if input.SortOrder != nil {
			sortOrder = *input.SortOrder
		} else if !exists {
			if err := tx.QueryRowContext(ctx,
				`SELECT coalesce(max(sort_order) + 1, 0) FROM space_sections WHERE user_id = ?`,
				userID).Scan(&sortOrder); err != nil {
				return err
			}
		}
		if exists {
			nextRev := currentRev + 1
			if _, err := tx.ExecContext(ctx,
				`UPDATE space_sections SET title = ?, sort_order = ?, revision = ?, updated_at = ?
				 WHERE user_id = ? AND id = ?`,
				title, sortOrder, nextRev, now, userID, id); err != nil {
				return err
			}
			result = SpaceSection{ID: id, Title: title, SortOrder: sortOrder, Revision: nextRev, UpdatedAt: now}
			return nil
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO space_sections (user_id, id, title, sort_order, revision, updated_at)
			 VALUES (?, ?, ?, ?, 1, ?)`,
			userID, id, title, sortOrder, now); err != nil {
			return err
		}
		result = SpaceSection{ID: id, Title: title, SortOrder: sortOrder, Revision: 1, UpdatedAt: now}
		return nil
	})
	return result, err
}

func (u *Universe) DeleteSpaceSection(ctx context.Context, userID, id string) error {
	if !ValidSpaceID(id) {
		return ErrInvalid
	}
	now := time.Now().Unix()
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx,
			`UPDATE space_pages SET section_id = NULL, revision = revision + 1, updated_at = ?
			 WHERE user_id = ? AND section_id = ?`,
			now, userID, id); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM space_sections WHERE user_id = ? AND id = ?`, userID, id)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			return sql.ErrNoRows
		}
		return nil
	})
}
