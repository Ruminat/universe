package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

var (
	ErrMissing    = errors.New("record not found")
	ErrInvalid    = errors.New("invalid change")
	ErrRevoked    = errors.New("credential revoked")
	ErrStateLimit = errors.New("too many state keys")
)

func (k ContentKind) Valid() bool {
	switch k {
	case Phrasebook:
		return PhrasebookEnabled
	case Document, Trip, Event, Medicine, Billing, Catalog, Naming, Politics:
		return true
	}
	return false
}

type ContentPage struct {
	Kind, AfterKind        ContentKind
	AfterOrder             int
	AfterID, Query, TripID string
	Limit                  int
}

func (u *Universe) Browse(ctx context.Context, userID string, page ContentPage) (_ []Content, err error) {
	result := make([]Content, 0, page.Limit)
	limit := page.Limit
	for len(result) < limit {
		batch, err := u.contentBatch(ctx, userID, page)
		if err != nil {
			return nil, err
		}
		for _, item := range batch {
			if page.Query != "" {
				var value any
				if err := json.Unmarshal(item.Body, &value); err != nil {
					return nil, err
				}
				if !strings.Contains(strings.ToLower(item.ID), page.Query) && !matchesContent(value, page.Query) {
					continue
				}
			}
			result = append(result, item)
			if len(result) == limit {
				return result, nil
			}
		}
		if len(batch) < page.Limit {
			break
		}
		last := batch[len(batch)-1]
		page.AfterKind, page.AfterOrder, page.AfterID = last.Kind, last.SortOrder, last.ID
		if page.Query != "" {
			// Keep the first page cheap for common matches, then amortize remote scans.
			page.Limit = max(limit, 100)
		}
	}
	return result, nil
}

func (u *Universe) LookupContent(ctx context.Context, userID string, kind ContentKind, ids []string) ([]Content, error) {
	encoded, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	return u.queryContent(ctx, len(ids), `
        SELECT kind, id, sort_order, CASE WHEN kind = 'trip' THEN json_remove(body, '$.items') ELSE body END, revision, version
        FROM content_items JOIN content_card_index USING (user_id, kind, id, sort_order)
        WHERE user_id = ? AND kind = ? AND id IN (SELECT value FROM json_each(?))
        ORDER BY sort_order, id`, userID, kind, string(encoded))
}

func (u *Universe) contentBatch(ctx context.Context, userID string, page ContentPage) ([]Content, error) {
	const selectContent = `
  SELECT kind, id, sort_order, CASE WHEN kind = 'trip' THEN json_remove(body, '$.items') ELSE body END, revision, version
  FROM content_items JOIN content_card_index USING (user_id, kind, id, sort_order)`
	if page.Kind == "" {
		return u.queryContent(ctx, page.Limit, selectContent+`
  WHERE user_id = ? AND (? OR kind != 'phrasebook') AND (kind, sort_order, id) > (?, ?, ?)
  ORDER BY kind, sort_order, id LIMIT ?`, userID, PhrasebookEnabled, page.AfterKind, page.AfterOrder, page.AfterID, page.Limit)
	}
	query := selectContent + ` WHERE user_id = ? AND kind = ? AND (sort_order, id) > (?, ?)`
	args := []any{userID, page.Kind, page.AfterOrder, page.AfterID}
	if page.TripID != "" {
		query += ` AND id IN (SELECT id FROM content_header_index WHERE user_id = ? AND kind = 'event' AND trip_id = ?)`
		args = append(args, userID, page.TripID)
	}
	return u.queryContent(ctx, page.Limit, query+` ORDER BY sort_order, id LIMIT ?`, append(args, page.Limit)...)
}

func (u *Universe) queryContent(ctx context.Context, capacity int, query string, args ...any) ([]Content, error) {
	var items []Content
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		rows, err := u.db.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		items, err = scanContent(rows, capacity)
		return err
	})
	if err != nil {
		return nil, err
	}
	return items, nil
}

func scanContent(rows *sql.Rows, capacity int) (_ []Content, err error) {
	defer func() { err = errors.Join(err, rows.Close()) }()
	result := make([]Content, 0, capacity)
	for rows.Next() {
		var item Content
		var body string
		if err := rows.Scan(&item.Kind, &item.ID, &item.SortOrder, &body, &item.Revision, &item.Version); err != nil {
			return nil, err
		}
		item.Body = json.RawMessage(body)
		result = append(result, item)
	}
	return result, rows.Err()
}

func matchesContent(value any, query string) bool {
	switch value := value.(type) {
	case string:
		return strings.Contains(strings.ToLower(value), query)
	case map[string]any:
		for _, v := range value {
			if matchesContent(v, query) {
				return true
			}
		}
	case []any:
		for _, v := range value {
			if matchesContent(v, query) {
				return true
			}
		}
	}
	return false
}

func (u *Universe) ContentItem(ctx context.Context, userID string, kind ContentKind, id string) (Content, error) {
	var item Content
	var body sql.NullString
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		item = Content{Kind: kind, ID: id}
		body = sql.NullString{}
		return u.db.QueryRowContext(ctx, `SELECT coalesce(i.sort_order, 0),
		CASE WHEN i.kind = 'trip' THEN json_remove(i.body, '$.items') ELSE i.body END,
		coalesce(i.revision, (SELECT max(c.revision) FROM change_log c
			WHERE c.user_id = requested.user_id AND c.entity = requested.kind AND c.entity_id = requested.id), 0), coalesce(card.version, '')
		FROM (SELECT ? AS user_id, ? AS kind, ? AS id) requested
		LEFT JOIN content_items i USING (user_id, kind, id)
		LEFT JOIN content_card_index card USING (user_id, kind, id)`, userID, kind, id).
			Scan(&item.SortOrder, &body, &item.Revision, &item.Version)
	})
	if err == nil && !body.Valid {
		return item, ErrMissing
	}
	item.Body = json.RawMessage(body.String)
	return item, err
}

func (u *Universe) DocumentID(ctx context.Context, userID, alias string) (string, error) {
	var id sql.NullString
	err := u.db.QueryRowContext(ctx, `SELECT coalesce(
   (SELECT document_id FROM document_aliases WHERE user_id = ? AND legacy_key = ?),
   (SELECT id FROM content_items WHERE user_id = ? AND kind = 'document'
    AND json_extract(body, '$.manifest.path') = ?))`, userID, alias, userID, alias).Scan(&id)
	if err == nil && !id.Valid {
		err = ErrMissing
	}
	return id.String, err
}

func (u *Universe) DocumentSource(ctx context.Context, userID string) (string, error) {
	var source sql.NullString
	err := u.db.QueryRowContext(ctx, `SELECT json_extract(CAST(data AS TEXT), '$.source') FROM import_sources
		WHERE user_id = ? AND path = 'data/docs.json'`, userID).Scan(&source)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return source.String, err
}

// InlineSources enumerates the privately staged presentation sources. Runtime
// files and credentials are outside import_sources and outside this query.
func (u *Universe) InlineSources(ctx context.Context, userID, after string, limit int) (_ []string, err error) {
	rows, err := u.db.QueryContext(ctx, `SELECT path FROM import_sources
		WHERE user_id = ? AND path GLOB 'inline/*' AND path > ? ORDER BY path LIMIT ?`, userID, after, limit)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	paths := make([]string, 0, limit)
	for rows.Next() {
		var path string
		if err := rows.Scan(&path); err != nil {
			return nil, err
		}
		paths = append(paths, path)
	}
	return paths, rows.Err()
}

func (u *Universe) InlineSource(ctx context.Context, userID, path string) (string, error) {
	var text string
	err := u.db.QueryRowContext(ctx, `SELECT CAST(data AS TEXT) FROM import_sources
		WHERE user_id = ? AND path GLOB 'inline/*' AND path = ?`, userID, path).Scan(&text)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrMissing
	}
	return text, err
}

// DocumentByURL resolves an explicitly recorded link only when it identifies
// one document in this account. Ambiguous links remain external links.
func (u *Universe) DocumentByURL(ctx context.Context, userID, url string) (string, error) {
	var id string
	err := u.db.QueryRowContext(ctx, `SELECT min(id) FROM content_items WHERE user_id=? AND kind='document'
  AND CASE json_type(body,'$.link') WHEN 'text' THEN json_extract(body,'$.link') ELSE json_extract(body,'$.link.url') END = ?
  HAVING count(*)=1`, userID, url).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrMissing
	}
	return id, err
}
