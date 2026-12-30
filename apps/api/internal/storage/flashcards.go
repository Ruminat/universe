package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"
	"time"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

const (
	FlashcardReadScope  = "read:flashcard"
	FlashcardWriteScope = "write:flashcard"
	MaxFlashcardImport  = 100
)

type FlashcardText struct {
	Deck  string `json:"deck" jsonschema:"Deck name, up to 160 UTF-8 bytes. Use the same name for cards in one deck."`
	Front string `json:"front" jsonschema:"Plain-text prompt, up to 2000 UTF-8 bytes."`
	Back  string `json:"back" jsonschema:"Plain-text answer, up to 4000 UTF-8 bytes."`
}

type FlashcardFields struct {
	Accent        string             `json:"accent,omitempty" jsonschema:"Optional color: orange (default), teal, blue, purple or yellow."`
	Pronunciation string             `json:"pronunciation,omitempty" jsonschema:"Pronunciation shown below the prompt, up to 240 UTF-8 bytes."`
	Hint          string             `json:"hint,omitempty" jsonschema:"Independently revealable clue, up to 600 UTF-8 bytes."`
	Examples      []FlashcardExample `json:"examples,omitempty" jsonschema:"Up to 5 example sentences on the answer side, in display order."`
	Note          string             `json:"note,omitempty" jsonschema:"Usage note or memory aid on the answer side, up to 1200 UTF-8 bytes."`
}

type FlashcardExample struct {
	Text        string `json:"text" jsonschema:"Example sentence, up to 600 UTF-8 bytes."`
	Highlight   string `json:"highlight,omitempty" jsonschema:"Exact case-sensitive substring of text to emphasize at its first occurrence, up to 160 UTF-8 bytes."`
	Translation string `json:"translation,omitempty" jsonschema:"Translation of this example, up to 600 UTF-8 bytes."`
}

type FlashcardImageDescription struct {
	Alt     string `json:"alt" jsonschema:"Describe the image for screen readers, up to 400 UTF-8 bytes."`
	Caption string `json:"caption,omitempty" jsonschema:"Visible caption, up to 400 UTF-8 bytes."`
	Side    string `json:"side,omitempty" jsonschema:"front (default) or back. Choose back if the image or its description gives away the answer."`
}

type FlashcardUpload struct {
	FlashcardImageDescription
	Base64 string `json:"base64" jsonschema:"Standard padded base64 of a PNG or JPEG, up to 96 KiB decoded and 1600 pixels per side. No URLs or data URI prefix."`
}

type FlashcardImportItem struct {
	FlashcardText
	FlashcardFields
}

type FlashcardDraft struct {
	FlashcardText
	FlashcardFields
	Image       *FlashcardUpload `json:"image,omitempty"`
	UniqueFront bool             `json:"uniqueFront,omitempty" jsonschema:"For an import with one card per prompt, set true to reject a matching front in the same deck, even if created by a different agent. Compare exact case after trimming surrounding whitespace."`
}

// Only the description and intrinsic dimensions travel with the list.
type FlashcardImage struct {
	FlashcardImageDescription
	Width  int `json:"width"`
	Height int `json:"height"`
}

type FlashcardDetails struct {
	FlashcardFields
	Image *FlashcardImage `json:"image,omitempty"`
}

type Flashcard struct {
	ID int64 `json:"id"`
	FlashcardText
	FlashcardDetails
}

type FlashcardQuery struct {
	Deck  string `json:"deck,omitempty" jsonschema:"Exact deck name. Omit to include all decks."`
	Front string `json:"front,omitempty" jsonschema:"Exact case-sensitive prompt. Use with deck to check the result of a creation before retrying."`
	After int64  `json:"after,omitempty" jsonschema:"For the next page, pass nextAfter with the same filters. Omit on the first page."`
	Limit int    `json:"limit,omitempty" jsonschema:"Page size from 1 to 10. Default 5."`
}

type FlashcardPage struct {
	Items     []Flashcard `json:"items"`
	NextAfter int64       `json:"nextAfter,omitempty"`
}

func (upload FlashcardUpload) decode() (*FlashcardImage, []byte, error) {
	upload.Alt = strings.TrimSpace(upload.Alt)
	upload.Caption = strings.TrimSpace(upload.Caption)
	if upload.Alt == "" || len(upload.Alt) > 400 || len(upload.Caption) > 400 ||
		(upload.Side != "" && upload.Side != "front" && upload.Side != "back") {
		return nil, nil, ErrInvalid
	}
	const maxBytes = 96 << 10
	if len(upload.Base64) > base64.StdEncoding.EncodedLen(maxBytes) {
		return nil, nil, ErrInvalid
	}
	data, err := base64.StdEncoding.Strict().DecodeString(upload.Base64)
	if err != nil {
		return nil, nil, ErrInvalid
	}
	// Bound decompression before decoding the full raster, including on retries.
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") || cfg.Width < 1 || cfg.Width > 1600 || cfg.Height < 1 || cfg.Height > 1600 {
		return nil, nil, ErrInvalid
	}
	if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
		return nil, nil, ErrInvalid
	}
	return &FlashcardImage{upload.FlashcardImageDescription, cfg.Width, cfg.Height}, data, nil
}

func (fields *FlashcardFields) validate() error {
	fields.Pronunciation = strings.TrimSpace(fields.Pronunciation)
	fields.Hint = strings.TrimSpace(fields.Hint)
	fields.Note = strings.TrimSpace(fields.Note)
	switch fields.Accent {
	case "", "orange", "teal", "blue", "purple", "yellow":
	default:
		return ErrInvalid
	}
	if len(fields.Pronunciation) > 240 || len(fields.Hint) > 600 || len(fields.Note) > 1200 || len(fields.Examples) > 5 {
		return ErrInvalid
	}
	for i := range fields.Examples {
		example := &fields.Examples[i]
		example.Text = strings.TrimSpace(example.Text)
		example.Translation = strings.TrimSpace(example.Translation)
		example.Highlight = strings.TrimSpace(example.Highlight)
		if example.Text == "" || len(example.Text) > 600 || len(example.Translation) > 600 ||
			len(example.Highlight) > 160 || !strings.Contains(example.Text, example.Highlight) {
			return ErrInvalid
		}
	}
	return nil
}

func (text *FlashcardText) validate() error {
	text.Deck = strings.TrimSpace(text.Deck)
	text.Front = strings.TrimSpace(text.Front)
	text.Back = strings.TrimSpace(text.Back)
	if text.Deck == "" || len(text.Deck) > 160 || text.Front == "" || len(text.Front) > 2000 || text.Back == "" || len(text.Back) > 4000 {
		return ErrInvalid
	}
	return nil
}

func (u *Universe) CreateFlashcard(ctx context.Context, request Request, draft FlashcardDraft) (int64, error) {
	if err := draft.FlashcardText.validate(); err != nil {
		return 0, err
	}
	if err := draft.FlashcardFields.validate(); err != nil {
		return 0, err
	}
	details := FlashcardDetails{FlashcardFields: draft.FlashcardFields}
	// A typed nil []byte would bind as an empty blob on Turso.
	var data any
	if draft.Image != nil {
		var err error
		details.Image, data, err = draft.Image.decode()
		if err != nil {
			return 0, err
		}
	}
	raw, err := json.Marshal(details)
	if err != nil {
		return 0, err
	}
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		// Check the deck inside the same write transaction as the insert. A
		// replay of this agent's request already returned its recorded ID.
		var id int64
		err := tx.QueryRowContext(ctx, `INSERT INTO flashcards(user_id, deck, front, back, details, image)
			SELECT ?, ?, ?, ?, ?, ?
			WHERE NOT ? OR NOT EXISTS (
				SELECT 1 FROM flashcards WHERE user_id = ? AND deck = ? AND front = ?
			) RETURNING id`, request.UserID, draft.Deck, draft.Front, draft.Back, string(raw), data,
			draft.UniqueFront, request.UserID, draft.Deck, draft.Front).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrConflict
		}
		return id, err
	})
}

func (u *Universe) ImportFlashcards(ctx context.Context, request Request, items []FlashcardImportItem) (int64, error) {
	if len(items) == 0 || len(items) > MaxFlashcardImport {
		return 0, ErrInvalid
	}
	type preparedCard struct {
		text    FlashcardText
		details string
	}
	prepared := make([]preparedCard, len(items))
	for i := range items {
		item := items[i]
		if err := item.FlashcardText.validate(); err != nil {
			return 0, err
		}
		if err := item.FlashcardFields.validate(); err != nil {
			return 0, err
		}
		raw, err := json.Marshal(FlashcardDetails{FlashcardFields: item.FlashcardFields})
		if err != nil {
			return 0, err
		}
		prepared[i] = preparedCard{text: item.FlashcardText, details: string(raw)}
	}
	return u.applyRequest(ctx, request, func(tx *sql.Tx) (int64, error) {
		var created int64
		for _, card := range prepared {
			res, err := tx.ExecContext(ctx, `INSERT INTO flashcards(user_id, deck, front, back, details, image)
				SELECT ?, ?, ?, ?, ?, NULL
				WHERE NOT EXISTS (
					SELECT 1 FROM flashcards WHERE user_id = ? AND deck = ? AND front = ?
				)`, request.UserID, card.text.Deck, card.text.Front, card.text.Back, card.details,
				request.UserID, card.text.Deck, card.text.Front)
			if err != nil {
				return 0, err
			}
			added, err := res.RowsAffected()
			if err != nil {
				return 0, err
			}
			created += added
		}
		return created, nil
	})
}

func (u *Universe) EnableFlashcardsPage(ctx context.Context, userID string) (bool, error) {
	res, err := u.db.ExecContext(ctx,
		`INSERT INTO flashcard_pages (user_id, created_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING`,
		userID, time.Now().Unix())
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (u *Universe) DeleteFlashcard(ctx context.Context, userID string, id int64) error {
	// Deleting an absent card is a successful retry, including after an uncertain commit.
	_, err := u.db.ExecContext(ctx, "DELETE FROM flashcards WHERE user_id = ? AND id = ?", userID, id)
	return err
}

func (u *Universe) FlashcardImage(ctx context.Context, userID string, id int64) ([]byte, error) {
	var data []byte
	err := retryTursoRead(ctx, func(ctx context.Context) error {
		return u.db.QueryRowContext(ctx, `SELECT image FROM flashcards
			WHERE user_id = ? AND id = ? AND image IS NOT NULL`, userID, id).Scan(&data)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrMissing
	}
	return data, err
}

func (u *Universe) Flashcards(ctx context.Context, userID string, query FlashcardQuery) (FlashcardPage, error) {
	return u.SearchFlashcards(ctx, userID, query, "")
}

func (u *Universe) SearchFlashcards(ctx context.Context, userID string, query FlashcardQuery, search string) (FlashcardPage, error) {
	query.Deck = strings.TrimSpace(query.Deck)
	query.Front = strings.TrimSpace(query.Front)
	search = strings.TrimSpace(search)
	if len(query.Deck) > 160 || len(query.Front) > 2000 || len(search) > 4000 || query.After < 0 || query.Limit < 1 || query.Limit > 30 {
		return FlashcardPage{}, ErrInvalid
	}
	// Fold in Go for Unicode matching on both SQLite and Turso.
	fold := cases.Fold()
	normalize := func(value string) string { return norm.NFC.String(fold.String(value)) }
	search = normalize(search)
	cards := make([]Flashcard, 0, query.Limit+1)
	batchSize := query.Limit + 1
	for len(cards) <= query.Limit {
		var batch []flashcardRow
		err := retryTursoRead(ctx, func(ctx context.Context) error {
			var err error
			batch, err = u.readFlashcardBatch(ctx, userID, query, batchSize)
			return err
		})
		if err != nil {
			return FlashcardPage{}, err
		}
		for _, row := range batch {
			if search != "" && !strings.Contains(normalize(row.Front), search) && !strings.Contains(normalize(row.Back), search) {
				continue
			}
			if err := json.Unmarshal([]byte(row.details), &row.FlashcardDetails); err != nil {
				return FlashcardPage{}, err
			}
			cards = append(cards, row.Flashcard)
			if len(cards) > query.Limit {
				break
			}
		}
		if len(batch) < batchSize {
			break
		}
		query.After = batch[len(batch)-1].ID
		// Amortize remote reads when the first batch has few matches.
		batchSize = 100
	}
	page := FlashcardPage{Items: cards}
	if len(cards) > query.Limit {
		page.Items = cards[:query.Limit]
		page.NextAfter = page.Items[query.Limit-1].ID
	}
	return page, nil
}

type flashcardRow struct {
	Flashcard
	details string
}

func (u *Universe) readFlashcardBatch(ctx context.Context, userID string, query FlashcardQuery, batchSize int) (_ []flashcardRow, err error) {
	rows, err := u.db.QueryContext(ctx, `SELECT id, deck, front, back, details FROM flashcards
		WHERE user_id = ? AND id > ? AND (? = '' OR deck = ?) AND (? = '' OR front = ?)
		ORDER BY id LIMIT ?`, userID, query.After, query.Deck, query.Deck, query.Front, query.Front, batchSize)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	cards := make([]flashcardRow, 0, batchSize)
	for rows.Next() {
		var card flashcardRow
		if err := rows.Scan(&card.ID, &card.Deck, &card.Front, &card.Back, &card.details); err != nil {
			return nil, err
		}
		cards = append(cards, card)
	}
	return cards, rows.Err()
}
