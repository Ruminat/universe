package storage

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
)

type ContentCard struct {
	ID           string          `json:"id"`
	Version      string          `json:"version"`
	Cards        int             `json:"cards"`
	Header       json.RawMessage `json:"header,omitempty"`
	LastEventDay string          `json:"lastEventDay,omitempty"`
	TripID       string          `json:"tripId,omitempty"`
	sortOrder    int
}

type ContentKindSummary struct {
	Invalid     bool          `json:"invalid,omitempty"`
	Count       int           `json:"count"`
	CardCount   int           `json:"cardCount"`
	Version     string        `json:"version"`
	LastUpdated int64         `json:"lastUpdated"`
	Items       []ContentCard `json:"items"`
}

type ContentSummarySnapshot struct {
	Version         string
	Kinds           map[ContentKind]ContentKindSummary
	Navigation      SpaceNavigation
	HasFlashcards   bool
	HasPrivateCards bool
}

// Sort the inputs to group_concat in a subquery for compatibility with Turso.
// Return the version once and scan the cards only if the snapshot changed.
const contentSummarySQL = `
	WITH snapshot AS (
	SELECT 'v2:' || ? || ':' || coalesce(group_concat(kind || '=' || version, ','), '') AS version
		FROM (
			SELECT kind, version FROM content_kind_summary
			WHERE user_id = ? AND (? OR kind != 'phrasebook') ORDER BY kind
		)
	)
SELECT snapshot.version, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
	FROM snapshot
	UNION ALL
	SELECT NULL, s.kind, s.item_count, s.card_count, s.version, s.updated_at, c.id, c.version, c.cards,
		s.kind = 'catalog' AND EXISTS (SELECT 1 FROM content_invalid_catalog WHERE user_id = ?), h.header,
		CASE WHEN c.kind = 'trip' AND coalesce(json_extract(h.header, '$.to'), '') = '' THEN (
			SELECT max(e.event_day) FROM content_header_index e
			WHERE e.kind = 'event' AND e.user_id = c.user_id AND e.trip_id = c.id
	) END, h.trip_id, c.sort_order
	FROM content_kind_summary s LEFT JOIN content_card_index c USING (user_id, kind)
LEFT JOIN content_header_index h ON c.kind IN ('catalog','trip','event')
		AND h.user_id = c.user_id AND h.kind = c.kind AND h.id = c.id
	WHERE s.user_id = ? AND (? OR s.kind != 'phrasebook') AND (SELECT version FROM snapshot) != ?`

// VerifyContentIndex compares every account's materialized index with the source
// rows in one read snapshot. It can run with a read-only Turso token.
func VerifyContentIndex(ctx context.Context, db *sql.DB) error {
	var differs bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM content_all_index_discrepancies)").Scan(&differs); err != nil {
		return err
	}
	if differs {
		return errors.New("content index differs from source data")
	}
	return nil
}

func (u *Universe) ContentSummary(ctx context.Context, userID string) (map[ContentKind]ContentKindSummary, error) {
	snapshot, err := u.ContentSummarySince(ctx, userID, "")
	return snapshot.Kinds, err
}

func (u *Universe) ContentSummarySince(ctx context.Context, userID, since string) (ContentSummarySnapshot, error) {
	var snapshot ContentSummarySnapshot
	err := retryTursoRead(ctx, func(ctx context.Context) (txErr error) {
		tx, err := u.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		if err != nil {
			return err
		}
		defer func() {
			if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) {
				txErr = errors.Join(txErr, rbErr)
			}
		}()
		nav, hasFlashcards, hasPrivateCards, navToken, err := readSpaceNavigationState(ctx, tx, userID)
		if err != nil {
			return err
		}
		sinceContent := ""
		if navPart, contentPart, ok := strings.Cut(since, "|"); ok && navPart == "nav:"+navToken {
			sinceContent = contentPart
		}
		base, err := readContentSummary(ctx, tx, userID, sinceContent)
		if err != nil {
			return err
		}
		base.Version = "nav:" + navToken + "|" + base.Version
		base.Navigation = nav
		base.HasFlashcards = hasFlashcards
		base.HasPrivateCards = hasPrivateCards
		snapshot = base
		return nil
	})
	return snapshot, err
}

func readContentSummary(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, userID, since string,
) (_ ContentSummarySnapshot, err error) {
	rows, err := q.QueryContext(ctx, contentSummarySQL, PhrasebookEnabled, userID, PhrasebookEnabled,
		userID, userID, PhrasebookEnabled, since)
	if err != nil {
		return ContentSummarySnapshot{}, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	result := ContentSummarySnapshot{Kinds: make(map[ContentKind]ContentKindSummary)}
	for rows.Next() {
		var token, kind, kindVersion, id, version, header, lastEventDay, tripID sql.NullString
		var count, cardCount, updated, cards, order sql.NullInt64
		var invalid sql.NullBool
		if err := rows.Scan(&token, &kind, &count, &cardCount, &kindVersion, &updated,
			&id, &version, &cards, &invalid, &header, &lastEventDay, &tripID, &order); err != nil {
			return ContentSummarySnapshot{}, err
		}
		if token.Valid {
			result.Version = token.String
			continue
		}
		contentKind := ContentKind(kind.String)
		if !contentKind.Valid() {
			continue
		}
		summary := ContentKindSummary{
			Count: int(count.Int64), CardCount: int(cardCount.Int64), Version: kindVersion.String,
			LastUpdated: updated.Int64, Invalid: invalid.Bool, Items: result.Kinds[contentKind].Items,
		}
		if summary.Items == nil {
			summary.Items = make([]ContentCard, 0, summary.Count)
		}
		if id.Valid {
			summary.Items = append(summary.Items, ContentCard{
				ID: id.String, Version: version.String, Cards: int(cards.Int64),
				Header: json.RawMessage(header.String), LastEventDay: lastEventDay.String,
				TripID:    tripID.String,
				sortOrder: int(order.Int64),
			})
		}
		result.Kinds[contentKind] = summary
	}
	if result.Version == since {
		result.Kinds = nil
	}
	// Keep sorting out of the SQL union so an origin read can stream metadata.
	for _, kind := range result.Kinds {
		slices.SortFunc(kind.Items, func(a, b ContentCard) int {
			return cmp.Or(cmp.Compare(a.sortOrder, b.sortOrder), cmp.Compare(a.ID, b.ID))
		})
	}
	return result, rows.Err()
}
