package storage

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	PageReadScope  = "read:page"
	PageWriteScope = "write:page"

	maxSpaceDescriptionRunes = 300
	maxSpaceContentBytes     = 192 * 1024
)

type SpacePageSummary struct {
	ID          string `json:"id"`
	SectionID   string `json:"sectionId,omitempty"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
	SortOrder   int    `json:"sortOrder"`
	Revision    int64  `json:"revision"`
	UpdatedAt   int64  `json:"updatedAt"`
}

type SpacePage struct {
	SpacePageSummary
	Content string      `json:"content"`
	Blocks  []PageBlock `json:"blocks,omitempty"`
}

type SpacePageInput struct {
	ID               string       `json:"id,omitempty"`
	SectionID        *string      `json:"sectionId,omitempty"`
	Title            string       `json:"title"`
	Description      *string      `json:"description,omitempty"`
	Icon             *string      `json:"icon,omitempty"`
	Content          *string      `json:"content,omitempty"`
	Blocks           *[]PageBlock `json:"blocks,omitempty"`
	SortOrder        *int         `json:"sortOrder,omitempty"`
	ExpectedRevision *int64       `json:"expectedRevision,omitempty"`
}

func normalizeSpaceIcon(icon string) (string, error) {
	trimmed := strings.TrimSpace(icon)
	if trimmed == "" {
		return "", nil
	}
	if !ValidBlockIcon(trimmed) {
		return "", ErrInvalid
	}
	return trimmed, nil
}

func normalizeSpaceDescription(desc string) (string, error) {
	trimmed := strings.TrimSpace(desc)
	if utf8.RuneCountInString(trimmed) > maxSpaceDescriptionRunes {
		return "", ErrInvalid
	}
	return trimmed, nil
}

func (u *Universe) ListSpacePages(ctx context.Context, userID, sectionID string) ([]SpacePageSummary, error) {
	if sectionID != "" && !ValidSpaceID(sectionID) {
		return nil, ErrInvalid
	}
	var out []SpacePageSummary
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		var err error
		out, err = listSpacePages(ctx, u.db, userID, sectionID)
		return err
	})
	return out, err
}

func listSpacePages(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, userID, sectionID string,
) (_ []SpacePageSummary, err error) {
	var rows *sql.Rows
	if sectionID != "" {
		rows, err = q.QueryContext(ctx,
			`SELECT id, coalesce(section_id, ''), title, description, icon, sort_order, revision, updated_at
			 FROM space_pages
			 WHERE user_id = ? AND section_id = ?
			 ORDER BY sort_order, id`, userID, sectionID)
	} else {
		rows, err = q.QueryContext(ctx,
			`SELECT id, coalesce(section_id, ''), title, description, icon, sort_order, revision, updated_at
			 FROM space_pages
			 WHERE user_id = ?
			 ORDER BY sort_order, id`, userID)
	}
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	pages := make([]SpacePageSummary, 0)
	for rows.Next() {
		var p SpacePageSummary
		if err := rows.Scan(&p.ID, &p.SectionID, &p.Title, &p.Description, &p.Icon, &p.SortOrder, &p.Revision, &p.UpdatedAt); err != nil {
			return nil, err
		}
		pages = append(pages, p)
	}
	return pages, rows.Err()
}

func (u *Universe) GetSpacePage(ctx context.Context, userID, id string) (SpacePage, error) {
	if !ValidSpaceID(id) {
		return SpacePage{}, ErrInvalid
	}
	var page SpacePage
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		var blocksRaw sql.NullString
		err := u.db.QueryRowContext(ctx,
			`SELECT id, coalesce(section_id, ''), title, description, icon, content, blocks_json, sort_order, revision, updated_at
			 FROM space_pages
			 WHERE user_id = ? AND id = ?`,
			userID, id).Scan(&page.ID, &page.SectionID, &page.Title, &page.Description, &page.Icon, &page.Content,
			&blocksRaw, &page.SortOrder, &page.Revision, &page.UpdatedAt)
		if err != nil {
			return err
		}
		page.Blocks, err = decodeBlocksJSON(blocksRaw)
		return err
	})
	return page, err
}

func (u *Universe) UpsertSpacePage(ctx context.Context, userID string, input SpacePageInput) (SpacePage, bool, error) {
	title, err := normalizeSpaceTitle(input.Title)
	if err != nil {
		return SpacePage{}, false, err
	}
	explicitID := strings.TrimSpace(input.ID)
	if explicitID != "" && !ValidSpaceID(explicitID) {
		return SpacePage{}, false, ErrInvalid
	}
	if input.ExpectedRevision != nil && *input.ExpectedRevision < 0 {
		return SpacePage{}, false, ErrInvalid
	}
	var desc string
	if input.Description != nil {
		desc, err = normalizeSpaceDescription(*input.Description)
		if err != nil {
			return SpacePage{}, false, err
		}
	}
	var icon string
	if input.Icon != nil {
		icon, err = normalizeSpaceIcon(*input.Icon)
		if err != nil {
			return SpacePage{}, false, err
		}
	}
	if input.Content != nil && len(*input.Content) > maxSpaceContentBytes {
		return SpacePage{}, false, ErrInvalid
	}
	var inputBlocks []PageBlock
	var inputBlocksJSON sql.NullString
	if input.Blocks != nil {
		var encoded string
		inputBlocks, encoded, err = normalizeAndMarshalBlocks(*input.Blocks)
		if err != nil {
			return SpacePage{}, false, err
		}
		inputBlocksJSON = sql.NullString{String: encoded, Valid: true}
	}
	now := time.Now().Unix()
	var result SpacePage
	created := false
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		id := explicitID
		if id == "" {
			var err error
			id, err = nextAvailableSpaceID(ctx, tx, "space_pages", userID, SlugifySpaceID(title, "page"))
			if err != nil {
				return err
			}
		}
		cur, curBlocksRaw, err := loadSpacePageForUpdate(ctx, tx, userID, id)
		exists := true
		if errors.Is(err, sql.ErrNoRows) {
			exists = false
		} else if err != nil {
			return err
		}
		if input.ExpectedRevision != nil {
			currentRev := int64(0)
			if exists {
				currentRev = cur.Revision
			}
			if currentRev != *input.ExpectedRevision {
				return &VersionConflict{Revision: currentRev}
			}
		}

		sectionID, sectionArg, err := resolveSpacePageSection(ctx, tx, userID, cur.SectionID, input.SectionID)
		if err != nil {
			return err
		}

		finalDesc := cur.Description
		if input.Description != nil {
			finalDesc = desc
		}
		finalIcon := cur.Icon
		if input.Icon != nil {
			finalIcon = icon
		}
		finalContent := cur.Content
		if input.Content != nil {
			finalContent = *input.Content
		}
		finalBlocksRaw := curBlocksRaw
		var finalBlocks []PageBlock
		if input.Blocks != nil {
			finalBlocksRaw = inputBlocksJSON
			finalBlocks = inputBlocks
		} else if exists {
			finalBlocks, err = decodeBlocksJSON(curBlocksRaw)
			if err != nil {
				return err
			}
		}
		sortOrder := cur.SortOrder
		if input.SortOrder != nil {
			sortOrder = *input.SortOrder
		} else if !exists {
			if err := tx.QueryRowContext(ctx,
				`SELECT coalesce(max(sort_order) + 1, 0) FROM space_pages WHERE user_id = ?`,
				userID).Scan(&sortOrder); err != nil {
				return err
			}
		}

		created = !exists
		if exists {
			nextRev := cur.Revision + 1
			if _, err := tx.ExecContext(ctx,
				`UPDATE space_pages
				 SET section_id = ?, title = ?, description = ?, icon = ?, content = ?, blocks_json = ?, sort_order = ?, revision = ?, updated_at = ?
				 WHERE user_id = ? AND id = ?`,
				sectionArg, title, finalDesc, finalIcon, finalContent, finalBlocksRaw, sortOrder, nextRev, now, userID, id); err != nil {
				return err
			}
			result = SpacePage{
				SpacePageSummary: SpacePageSummary{
					ID: id, SectionID: sectionID, Title: title, Description: finalDesc, Icon: finalIcon,
					SortOrder: sortOrder, Revision: nextRev, UpdatedAt: now,
				},
				Content: finalContent,
				Blocks:  finalBlocks,
			}
			return nil
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO space_pages (user_id, id, section_id, title, description, icon, content, blocks_json, sort_order, revision, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
			userID, id, sectionArg, title, finalDesc, finalIcon, finalContent, finalBlocksRaw, sortOrder, now); err != nil {
			return err
		}
		result = SpacePage{
			SpacePageSummary: SpacePageSummary{
				ID: id, SectionID: sectionID, Title: title, Description: finalDesc, Icon: finalIcon,
				SortOrder: sortOrder, Revision: 1, UpdatedAt: now,
			},
			Content: finalContent,
			Blocks:  finalBlocks,
		}
		return nil
	})
	return result, created, err
}

func resolveSpacePageSection(ctx context.Context, tx *sql.Tx, userID, currentSectionID string, inputSectionID *string) (string, any, error) {
	sectionID := currentSectionID
	if inputSectionID != nil {
		sectionID = strings.TrimSpace(*inputSectionID)
	}
	if sectionID == "" {
		return "", nil, nil
	}
	if !ValidSpaceID(sectionID) {
		return "", nil, ErrInvalid
	}
	var found int
	if err := tx.QueryRowContext(ctx,
		`SELECT 1 FROM space_sections WHERE user_id = ? AND id = ?`,
		userID, sectionID).Scan(&found); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil, ErrInvalid
		}
		return "", nil, err
	}
	return sectionID, sectionID, nil
}

func (u *Universe) HasSpacePage(ctx context.Context, userID, id string) (bool, error) {
	if !ValidSpaceID(id) {
		return false, nil
	}
	var found int
	err := u.db.QueryRowContext(ctx, `SELECT 1 FROM space_pages WHERE user_id = ? AND id = ?`, userID, id).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (u *Universe) DeleteSpacePage(ctx context.Context, userID, id string) error {
	if !ValidSpaceID(id) {
		return ErrInvalid
	}
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM space_pages WHERE user_id = ? AND id = ?`, userID, id)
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
		_, err = tx.ExecContext(ctx, `UPDATE private_cards SET page_id = '' WHERE user_id = ? AND page_id = ?`, userID, id)
		return err
	})
}
