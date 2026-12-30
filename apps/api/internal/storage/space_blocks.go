package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	maxSpaceBlocks       = 100
	maxBlockSummaryRunes = 300
	maxCatalogGroupIDs   = 100
)

var validBlockIcon = regexp.MustCompile(`^[a-z0-9-]{1,64}$`)

type PageBlock struct {
	ID          string          `json:"id"`
	Type        string          `json:"type"` // "markdown" | "widget" | "group"
	Title       string          `json:"title,omitempty"`
	Summary     string          `json:"summary,omitempty"`
	Description string          `json:"description,omitempty"`
	Color       string          `json:"color,omitempty"`
	Icon        string          `json:"icon,omitempty"`
	Open        *bool           `json:"open,omitempty"`
	Markdown    string          `json:"markdown,omitempty"`
	Widget      string          `json:"widget,omitempty"`
	Props       json.RawMessage `json:"props,omitempty"`
}

type WidgetDescriptor struct {
	Key         string `json:"key"`
	Title       string `json:"title"`
	Description string `json:"description"`
	ContentKind string `json:"contentKind"`
	HasData     bool   `json:"hasData"`
}

var widgetCatalog = []WidgetDescriptor{
	{Key: "documents", Title: "Documents", Description: "Documents and Google Drive links", ContentKind: string(Document)},
	{Key: "billing", Title: "Billing", Description: "Billing details and payment info", ContentKind: string(Billing)},
	{Key: "travel", Title: "Travel", Description: "Trips and itinerary events", ContentKind: string(Trip)},
	{Key: "phrasebook", Title: "Phrasebook", Description: "Personal phrasebook", ContentKind: string(Phrasebook)},
	{Key: "medicine", Title: "Medicine", Description: "Medical timeline, topics and insurance", ContentKind: string(Medicine)},
	{Key: "catalog", Title: "Catalog", Description: "Categorized catalog entries", ContentKind: string(Catalog)},
	{Key: "politics", Title: "Politics", Description: "Political compass and positions", ContentKind: string(Politics)},
	{Key: "naming", Title: "Naming", Description: "File and document naming rules", ContentKind: string(Naming)},
}

func ValidBlockColor(color string) bool {
	switch color {
	case "blue", "teal", "green", "yellow", "orange", "red", "purple", "lightblue", "plain":
		return true
	default:
		return false
	}
}

func ValidBlockIcon(icon string) bool {
	return validBlockIcon.MatchString(icon)
}

func ValidWidgetKey(key string) bool {
	switch key {
	case "documents", "billing", "travel", "phrasebook", "medicine", "catalog", "politics", "naming":
		return true
	default:
		return false
	}
}

func normalizePageBlock(b PageBlock) (PageBlock, error) {
	b.ID = strings.TrimSpace(b.ID)
	if !ValidSpaceID(b.ID) {
		return PageBlock{}, ErrInvalid
	}
	b.Title = strings.TrimSpace(b.Title)
	if utf8.RuneCountInString(b.Title) > maxSpaceTitleRunes {
		return PageBlock{}, ErrInvalid
	}
	b.Summary = strings.TrimSpace(b.Summary)
	if utf8.RuneCountInString(b.Summary) > maxBlockSummaryRunes {
		return PageBlock{}, ErrInvalid
	}
	b.Description = strings.TrimSpace(b.Description)
	if utf8.RuneCountInString(b.Description) > maxSpaceDescriptionRunes {
		return PageBlock{}, ErrInvalid
	}
	b.Color = strings.TrimSpace(b.Color)
	if b.Color != "" && !ValidBlockColor(b.Color) {
		return PageBlock{}, ErrInvalid
	}
	b.Icon = strings.TrimSpace(b.Icon)
	if b.Icon != "" && !ValidBlockIcon(b.Icon) {
		return PageBlock{}, ErrInvalid
	}

	rawProps := bytes.TrimSpace(b.Props)
	if len(rawProps) == 0 || bytes.Equal(rawProps, []byte("null")) {
		rawProps = nil
	}
	b.Props = nil

	switch b.Type {
	case "markdown":
		if strings.TrimSpace(b.Markdown) == "" && b.Title == "" {
			return PageBlock{}, ErrInvalid
		}
		if b.Widget != "" || len(rawProps) > 0 {
			return PageBlock{}, ErrInvalid
		}
	case "widget":
		if !ValidWidgetKey(b.Widget) || b.Markdown != "" {
			return PageBlock{}, ErrInvalid
		}
		if len(rawProps) > 0 {
			props, err := normalizeWidgetProps(b.Widget, rawProps)
			if err != nil {
				return PageBlock{}, err
			}
			b.Props = props
		}
	case "group":
		if b.Title == "" || b.Markdown != "" || b.Widget != "" || len(rawProps) > 0 {
			return PageBlock{}, ErrInvalid
		}
	default:
		return PageBlock{}, ErrInvalid
	}
	return b, nil
}

func decodeStrictJSON(raw []byte, dest any) error {
	if len(raw) == 0 || raw[0] != '{' || !ValidJSON(raw) {
		return ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dest); err != nil {
		return ErrInvalid
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return ErrInvalid
	}
	return nil
}

func normalizeWidgetProps(widget string, raw []byte) (json.RawMessage, error) {
	switch widget {
	case "medicine":
		var p struct {
			View string `json:"view,omitempty"`
		}
		if err := decodeStrictJSON(raw, &p); err != nil {
			return nil, err
		}
		switch p.View {
		case "", "full", "timeline", "topics", "reference":
		default:
			return nil, ErrInvalid
		}
		if p.View == "" {
			return nil, nil
		}
		return json.Marshal(p)
	case "travel":
		var p struct {
			ShowYears string `json:"showYears,omitempty"`
		}
		if err := decodeStrictJSON(raw, &p); err != nil {
			return nil, err
		}
		switch p.ShowYears {
		case "", "all", "upcoming", "past":
		default:
			return nil, ErrInvalid
		}
		if p.ShowYears == "" {
			return nil, nil
		}
		return json.Marshal(p)
	case "catalog":
		var p struct {
			GroupIDs []string `json:"groupIds,omitempty"`
		}
		if err := decodeStrictJSON(raw, &p); err != nil {
			return nil, err
		}
		if len(p.GroupIDs) > maxCatalogGroupIDs {
			return nil, ErrInvalid
		}
		for i, id := range p.GroupIDs {
			id = strings.TrimSpace(id)
			if id == "" || len(id) > 200 {
				return nil, ErrInvalid
			}
			p.GroupIDs[i] = id
		}
		if len(p.GroupIDs) == 0 {
			return nil, nil
		}
		return json.Marshal(p)
	case "documents":
		var p struct {
			Title string `json:"title,omitempty"`
		}
		if err := decodeStrictJSON(raw, &p); err != nil {
			return nil, err
		}
		p.Title = strings.TrimSpace(p.Title)
		if utf8.RuneCountInString(p.Title) > maxSpaceTitleRunes {
			return nil, ErrInvalid
		}
		if p.Title == "" {
			return nil, nil
		}
		return json.Marshal(p)
	default:
		var empty struct{}
		if err := decodeStrictJSON(raw, &empty); err != nil {
			return nil, err
		}
		return nil, nil
	}
}

func normalizeAndMarshalBlocks(blocks []PageBlock) ([]PageBlock, string, error) {
	if len(blocks) > maxSpaceBlocks {
		return nil, "", ErrInvalid
	}
	normalized := make([]PageBlock, 0, len(blocks))
	seen := make(map[string]struct{}, len(blocks))
	for _, b := range blocks {
		clean, err := normalizePageBlock(b)
		if err != nil {
			return nil, "", err
		}
		if _, dup := seen[clean.ID]; dup {
			return nil, "", ErrInvalid
		}
		seen[clean.ID] = struct{}{}
		normalized = append(normalized, clean)
	}
	encoded, err := json.Marshal(normalized)
	if err != nil {
		return nil, "", err
	}
	if len(encoded) > maxSpaceContentBytes {
		return nil, "", ErrInvalid
	}
	return normalized, string(encoded), nil
}

func decodeBlocksJSON(raw sql.NullString) ([]PageBlock, error) {
	if !raw.Valid || strings.TrimSpace(raw.String) == "" {
		return nil, nil
	}
	var blocks []PageBlock
	if err := json.Unmarshal([]byte(raw.String), &blocks); err != nil {
		return nil, err
	}
	return blocks, nil
}

func (u *Universe) ListWidgets(ctx context.Context, userID string) ([]WidgetDescriptor, error) {
	var out []WidgetDescriptor
	err := retryTursoRead(ctx, func(ctx context.Context) (err error) {
		rows, err := u.db.QueryContext(ctx,
			`SELECT DISTINCT kind FROM content_items WHERE user_id = ?`, userID)
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, rows.Close()) }()
		hasKind := make(map[string]bool)
		for rows.Next() {
			var kind string
			if err := rows.Scan(&kind); err != nil {
				return err
			}
			hasKind[kind] = true
		}
		if err := rows.Err(); err != nil {
			return err
		}
		widgets := make([]WidgetDescriptor, len(widgetCatalog))
		for i, desc := range widgetCatalog {
			desc.HasData = hasKind[desc.ContentKind]
			widgets[i] = desc
		}
		out = widgets
		return nil
	})
	return out, err
}

func loadSpacePageForUpdate(ctx context.Context, tx *sql.Tx, userID, pageID string) (SpacePage, sql.NullString, error) {
	var page SpacePage
	var blocksRaw sql.NullString
	err := tx.QueryRowContext(ctx,
		`SELECT id, coalesce(section_id, ''), title, description, icon, content, blocks_json, sort_order, revision, updated_at
		 FROM space_pages WHERE user_id = ? AND id = ?`,
		userID, pageID).Scan(&page.ID, &page.SectionID, &page.Title, &page.Description, &page.Icon, &page.Content,
		&blocksRaw, &page.SortOrder, &page.Revision, &page.UpdatedAt)
	return page, blocksRaw, err
}

func (u *Universe) UpsertSpacePageBlock(ctx context.Context, userID, pageID string, expectedRevision *int64, block PageBlock, beforeBlockID string) (SpacePage, error) {
	if !ValidSpaceID(pageID) {
		return SpacePage{}, ErrInvalid
	}
	beforeBlockID = strings.TrimSpace(beforeBlockID)
	if beforeBlockID != "" && !ValidSpaceID(beforeBlockID) {
		return SpacePage{}, ErrInvalid
	}
	if expectedRevision != nil && *expectedRevision < 0 {
		return SpacePage{}, ErrInvalid
	}
	cleanBlock, err := normalizePageBlock(block)
	if err != nil {
		return SpacePage{}, err
	}

	now := time.Now().Unix()
	var result SpacePage
	err = transact(ctx, u.db, func(tx *sql.Tx) error {
		cur, blocksRaw, err := loadSpacePageForUpdate(ctx, tx, userID, pageID)
		if err != nil {
			return err
		}
		if expectedRevision != nil && cur.Revision != *expectedRevision {
			return &VersionConflict{Revision: cur.Revision}
		}
		var blocks []PageBlock
		if !blocksRaw.Valid {
			if strings.TrimSpace(cur.Content) != "" {
				blocks = []PageBlock{{
					ID:       "content",
					Type:     "markdown",
					Markdown: cur.Content,
				}}
			}
		} else {
			blocks, err = decodeBlocksJSON(blocksRaw)
			if err != nil {
				return err
			}
		}

		existingIdx := slices.IndexFunc(blocks, func(b PageBlock) bool { return b.ID == cleanBlock.ID })
		if existingIdx >= 0 {
			if beforeBlockID == "" || beforeBlockID == cleanBlock.ID {
				blocks[existingIdx] = cleanBlock
			} else {
				blocks = slices.Delete(blocks, existingIdx, existingIdx+1)
				targetIdx := slices.IndexFunc(blocks, func(b PageBlock) bool { return b.ID == beforeBlockID })
				if targetIdx < 0 {
					return ErrInvalid
				}
				blocks = slices.Insert(blocks, targetIdx, cleanBlock)
			}
		} else if beforeBlockID != "" {
			targetIdx := slices.IndexFunc(blocks, func(b PageBlock) bool { return b.ID == beforeBlockID })
			if targetIdx < 0 {
				return ErrInvalid
			}
			blocks = slices.Insert(blocks, targetIdx, cleanBlock)
		} else {
			blocks = append(blocks, cleanBlock)
		}

		normalized, encoded, err := normalizeAndMarshalBlocks(blocks)
		if err != nil {
			return err
		}
		nextRev := cur.Revision + 1
		if _, err := tx.ExecContext(ctx,
			`UPDATE space_pages SET blocks_json = ?, revision = ?, updated_at = ?
			 WHERE user_id = ? AND id = ?`,
			encoded, nextRev, now, userID, pageID); err != nil {
			return err
		}
		cur.Revision = nextRev
		cur.UpdatedAt = now
		cur.Blocks = normalized
		result = cur
		return nil
	})
	return result, err
}

func (u *Universe) DeleteSpacePageBlock(ctx context.Context, userID, pageID string, expectedRevision *int64, blockID string) (SpacePage, error) {
	if !ValidSpaceID(pageID) || !ValidSpaceID(blockID) {
		return SpacePage{}, ErrInvalid
	}
	if expectedRevision != nil && *expectedRevision < 0 {
		return SpacePage{}, ErrInvalid
	}
	now := time.Now().Unix()
	var result SpacePage
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		cur, blocksRaw, err := loadSpacePageForUpdate(ctx, tx, userID, pageID)
		if err != nil {
			return err
		}
		if expectedRevision != nil && cur.Revision != *expectedRevision {
			return &VersionConflict{Revision: cur.Revision}
		}
		blocks, err := decodeBlocksJSON(blocksRaw)
		if err != nil {
			return err
		}
		idx := slices.IndexFunc(blocks, func(b PageBlock) bool { return b.ID == blockID })
		if idx < 0 {
			return sql.ErrNoRows
		}
		blocks = slices.Delete(blocks, idx, idx+1)
		normalized, encoded, err := normalizeAndMarshalBlocks(blocks)
		if err != nil {
			return err
		}
		nextRev := cur.Revision + 1
		if _, err := tx.ExecContext(ctx,
			`UPDATE space_pages SET blocks_json = ?, revision = ?, updated_at = ?
			 WHERE user_id = ? AND id = ?`,
			encoded, nextRev, now, userID, pageID); err != nil {
			return err
		}
		cur.Revision = nextRev
		cur.UpdatedAt = now
		cur.Blocks = normalized
		result = cur
		return nil
	})
	return result, err
}

func (u *Universe) ReorderSpacePageBlocks(ctx context.Context, userID, pageID string, expectedRevision *int64, blockIDs []string) (SpacePage, error) {
	if !ValidSpaceID(pageID) {
		return SpacePage{}, ErrInvalid
	}
	if expectedRevision != nil && *expectedRevision < 0 {
		return SpacePage{}, ErrInvalid
	}
	now := time.Now().Unix()
	var result SpacePage
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		cur, blocksRaw, err := loadSpacePageForUpdate(ctx, tx, userID, pageID)
		if err != nil {
			return err
		}
		if expectedRevision != nil && cur.Revision != *expectedRevision {
			return &VersionConflict{Revision: cur.Revision}
		}
		blocks, err := decodeBlocksJSON(blocksRaw)
		if err != nil {
			return err
		}
		if len(blockIDs) != len(blocks) {
			return ErrInvalid
		}
		byID := make(map[string]PageBlock, len(blocks))
		for _, b := range blocks {
			byID[b.ID] = b
		}
		reordered := make([]PageBlock, 0, len(blockIDs))
		seen := make(map[string]struct{}, len(blockIDs))
		for _, id := range blockIDs {
			b, ok := byID[id]
			if !ok {
				return ErrInvalid
			}
			if _, dup := seen[id]; dup {
				return ErrInvalid
			}
			seen[id] = struct{}{}
			reordered = append(reordered, b)
		}
		normalized, encoded, err := normalizeAndMarshalBlocks(reordered)
		if err != nil {
			return err
		}
		nextRev := cur.Revision + 1
		if _, err := tx.ExecContext(ctx,
			`UPDATE space_pages SET blocks_json = ?, revision = ?, updated_at = ?
			 WHERE user_id = ? AND id = ?`,
			encoded, nextRev, now, userID, pageID); err != nil {
			return err
		}
		cur.Revision = nextRev
		cur.UpdatedAt = now
		cur.Blocks = normalized
		result = cur
		return nil
	})
	return result, err
}
