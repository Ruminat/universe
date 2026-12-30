package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"universe-api/internal/contentfields"

	"golang.org/x/text/language"
)

// Keep one edit well below the 64 KiB HTTP limit, including explicit removals.
// Two complete book images fit within the existing 512 KiB response budget.
const (
	maxPhrasebookBytes = 160 << 10
	maxPhrasebookPart  = 24 << 10
)

var phrasebookID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$`)

func addBookID(ids map[string]bool, id string) bool {
	if !phrasebookID.MatchString(id) || ids[id] {
		return false
	}
	ids[id] = true
	return true
}

func canonicalTag(s string) (string, error) {
	if s == "" || strings.Contains(s, "_") {
		return "", ErrInvalid
	}
	tag, err := language.Parse(s)
	if err != nil {
		return "", ErrInvalid
	}
	return tag.String(), nil
}

func bookString(object bookObject, key string) string {
	value, ok := object[key].(string)
	if !ok {
		return ""
	}
	return value
}
func validStoredTag(s string) bool { tag, err := canonicalTag(s); return err == nil && tag == s }

func validatePhrasebook(body json.RawMessage) error {
	if len(body) > maxPhrasebookBytes || !json.Valid(body) {
		return ErrInvalid
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	// The same spelling and types must work for SQLite JSON paths and for Web.
	// Parsing the original object also rejects duplicate keys before a rollback.
	value, err := jsonValue(decoder)
	book, ok := value.(map[string]any)
	if err != nil || !ok || !validStoredTag(bookString(book, "baseLanguageTag")) {
		return ErrInvalid
	}
	languages, err := readBookList(book, "languages")
	if err != nil || languages == nil {
		return ErrInvalid
	}
	categories, err := readBookList(book, "categories")
	if err != nil || categories == nil {
		return ErrInvalid
	}
	phrases, err := readBookList(book, "phrases")
	if err != nil || phrases == nil {
		return ErrInvalid
	}
	languageIDs, categoryIDs, phraseIDs := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, l := range languages {
		dir := bookString(l, "direction")
		if !addBookID(languageIDs, bookString(l, "id")) || !contentfields.ValidText(bookString(l, "label")) || !validStoredTag(bookString(l, "tag")) || (dir != "ltr" && dir != "rtl") {
			return ErrInvalid
		}
	}
	for _, c := range categories {
		if !addBookID(categoryIDs, bookString(c, "id")) || !contentfields.ValidText(bookString(c, "title")) {
			return ErrInvalid
		}
	}
	for _, p := range phrases {
		if !addBookID(phraseIDs, bookString(p, "id")) || !categoryIDs[bookString(p, "categoryId")] || !contentfields.ValidText(bookString(p, "meaning")) || !optionalStrings(p, "context") {
			return ErrInvalid
		}
		variants, err := readBookList(p, "variants")
		if err != nil || variants == nil {
			return ErrInvalid
		}
		ids := map[string]bool{}
		for _, v := range variants {
			if !addBookID(ids, bookString(v, "id")) || !languageIDs[bookString(v, "languageId")] || !contentfields.ValidText(bookString(v, "text")) || !contentfields.ValidText(bookString(v, "pronunciation")) || !optionalStrings(v, "usageNote") {
				return ErrInvalid
			}
			if _, present := v["register"]; present && !slices.Contains([]string{"polite", "casual", "neutral"}, bookString(v, "register")) {
				return ErrInvalid
			}
		}
	}
	if len(body) <= maxPhrasebookPart {
		return nil
	}
	var parts map[string]json.RawMessage
	if json.Unmarshal(body, &parts) != nil || len(parts["languages"])+len(parts["categories"]) > maxPhrasebookPart {
		return ErrInvalid
	}
	var rows []json.RawMessage
	if json.Unmarshal(parts["phrases"], &rows) != nil {
		return ErrInvalid
	}
	for _, row := range rows {
		if len(row) > maxPhrasebookPart {
			return ErrInvalid
		}
	}
	return nil
}

type PhrasebookPreference struct {
	LanguageID *string `json:"languageId"`
	Revision   int64   `json:"revision"`
}
type preferenceReader interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func readPhrasebookPreference(ctx context.Context, db preferenceReader, userID string) (PhrasebookPreference, error) {
	var p PhrasebookPreference
	err := db.QueryRowContext(ctx, "SELECT language_id,revision FROM phrasebook_preferences WHERE user_id=?", userID).Scan(&p.LanguageID, &p.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	return p, err
}

func (u *Universe) PhrasebookPreference(ctx context.Context, userID string) (PhrasebookPreference, error) {
	return readPhrasebookPreference(ctx, u.db, userID)
}

func (u *Universe) SelectPhrasebookLanguage(ctx context.Context, r Request, expected int64, id string) (int64, error) {
	return u.applyRequest(ctx, r, func(tx *sql.Tx) (int64, error) {
		return selectPhrasebookLanguage(ctx, tx, r.UserID, expected, id)
	})
}

func selectPhrasebookLanguage(ctx context.Context, tx *sql.Tx, userID string, expected int64, id string) (int64, error) {
	p, err := readPhrasebookPreference(ctx, tx, userID)
	if err != nil {
		return 0, err
	}
	if p.Revision != expected {
		return 0, &VersionConflict{Revision: p.Revision}
	}
	var exists bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM content_items i,json_each(i.body,'$.languages') l WHERE i.user_id=? AND i.kind='phrasebook' AND l.value->>'$.id'=?)`, userID, id).Scan(&exists)
	if err != nil {
		return 0, err
	}
	if !exists {
		return 0, ErrInvalid
	}
	if p.LanguageID != nil && *p.LanguageID == id {
		return p.Revision, nil
	}
	revision := p.Revision + 1
	_, err = tx.ExecContext(ctx, `INSERT INTO phrasebook_preferences VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET language_id=excluded.language_id,revision=excluded.revision`, userID, id, revision)
	return revision, err
}

func preparePhrasebook(ctx context.Context, tx *sql.Tx, userID, id string, after *contentSnapshot) error {
	if !PhrasebookEnabled || id != "phrasebook" {
		return ErrInvalid
	}
	var body string
	if after != nil {
		if after.Order != 0 {
			return ErrInvalid
		}
		if err := validatePhrasebook(after.Body); err != nil {
			return err
		}
		body = string(after.Body)
	} else {
		body = "{}"
	}
	_, err := tx.ExecContext(ctx, `UPDATE phrasebook_preferences SET language_id=NULL,revision=revision+1 WHERE user_id=? AND language_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(?,'$.languages') WHERE value->>'$.id'=language_id)`, userID, body)
	return err
}
