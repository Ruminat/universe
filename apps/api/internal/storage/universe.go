package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

var ErrConflict = errors.New("storage revision conflict")

type ContentKind string

const (
	Document   ContentKind = "document"
	Trip       ContentKind = "trip"
	Event      ContentKind = "event"
	Medicine   ContentKind = "medicine"
	Billing    ContentKind = "billing"
	Catalog    ContentKind = "catalog"
	Naming     ContentKind = "naming"
	Politics   ContentKind = "politics"
	Phrasebook ContentKind = "phrasebook"
)

type Content struct {
	Kind      ContentKind
	ID        string
	SortOrder int
	Body      json.RawMessage
	Revision  int64
	Version   string `json:"-"`
}

type Universe struct {
	db *sql.DB
}

func NewUniverse(db *sql.DB) *Universe {
	return &Universe{db: db}
}

// ListContent returns one content type in display order.
func (u *Universe) ListContent(ctx context.Context, kind ContentKind) (_ []Content, err error) {
	rows, err := u.db.QueryContext(ctx, `
		SELECT id, sort_order, body, revision FROM content_items
		WHERE user_id = `+legacyOwnerID+` AND kind = ? ORDER BY sort_order, id`, kind)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	var items []Content
	for rows.Next() {
		item := Content{Kind: kind}
		var body string
		if err := rows.Scan(&item.ID, &item.SortOrder, &body, &item.Revision); err != nil {
			return nil, err
		}
		item.Body = json.RawMessage(body)
		items = append(items, item)
	}
	return items, rows.Err()
}

// PutContent uses revision zero for insert and requires the current revision for updates.
func (u *Universe) PutContent(ctx context.Context, item Content) (int64, error) {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(item.Body, &object); err != nil || object == nil {
		return 0, errors.New("content body must be a JSON object")
	}
	var revision int64
	err := transact(ctx, u.db, func(tx *sql.Tx) error {
		var err error
		revision, err = recordChange(ctx, tx, string(item.Kind), item.ID)
		if err != nil {
			return err
		}
		var result sql.Result
		if item.Revision == 0 {
			result, err = tx.ExecContext(ctx, `
				INSERT INTO content_items(user_id, kind, id, sort_order, body, revision)
				VALUES (`+legacyOwnerID+`, ?, ?, ?, ?, ?) ON CONFLICT(user_id, kind, id) DO NOTHING`,
				item.Kind, item.ID, item.SortOrder, string(item.Body), revision)
		} else {
			result, err = tx.ExecContext(ctx, `
				UPDATE content_items SET sort_order = ?, body = ?, revision = ?
				WHERE user_id = `+legacyOwnerID+` AND kind = ? AND id = ? AND revision = ?`,
				item.SortOrder, string(item.Body), revision, item.Kind, item.ID, item.Revision)
		}
		return expectChange(result, err)
	})
	if err != nil {
		return 0, err
	}
	return revision, nil
}

func recordChange(ctx context.Context, tx *sql.Tx, entity, id string) (int64, error) {
	var revision int64
	err := tx.QueryRowContext(ctx, `
		INSERT INTO change_log(user_id, entity, entity_id, operation, recorded_at)
		VALUES (`+legacyOwnerID+`, ?, ?, 'put', ?) RETURNING revision`, entity, id, time.Now().Unix()).Scan(&revision)
	return revision, err
}

func expectChange(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrConflict
	}
	return nil
}
