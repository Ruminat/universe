package storage

import (
	"cmp"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	maxSpaceIDLength   = 80
	maxSpaceTitleRunes = 120
)

var validSpaceID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`)

var cyrillicTranslit = map[rune]string{
	'а': "a", 'б': "b", 'в': "v", 'г': "g", 'д': "d", 'е': "e", 'ё': "e",
	'ж': "zh", 'з': "z", 'и': "i", 'й': "y", 'к': "k", 'л': "l", 'м': "m",
	'н': "n", 'о': "o", 'п': "p", 'р': "r", 'с': "s", 'т': "t", 'у': "u",
	'ф': "f", 'х': "h", 'ц': "ts", 'ч': "ch", 'ш': "sh", 'щ': "sch",
	'ъ': "", 'ы': "y", 'ь': "", 'э': "e", 'ю': "yu", 'я': "ya",
}

type SpaceNavigation struct {
	Sections []SpaceSection     `json:"sections"`
	Pages    []SpacePageSummary `json:"pages"`
}

func ValidSpaceID(id string) bool {
	return len(id) > 0 && len(id) <= maxSpaceIDLength && validSpaceID.MatchString(id)
}

func SlugifySpaceID(title, fallback string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(title)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastDash = false
			continue
		}
		if tr, ok := cyrillicTranslit[r]; ok {
			if tr != "" {
				b.WriteString(tr)
				lastDash = false
			}
			continue
		}
		if b.Len() > 0 && !lastDash {
			b.WriteByte('-')
			lastDash = true
		}
	}
	slug := strings.Trim(b.String(), "-")
	if len(slug) > 64 {
		slug = strings.TrimRight(slug[:64], "-")
	}
	if !ValidSpaceID(slug) {
		return fallback
	}
	return slug
}

func normalizeSpaceTitle(title string) (string, error) {
	trimmed := strings.TrimSpace(title)
	if trimmed == "" || utf8.RuneCountInString(trimmed) > maxSpaceTitleRunes {
		return "", ErrInvalid
	}
	return trimmed, nil
}

func nextAvailableSpaceID(ctx context.Context, tx *sql.Tx, table, userID, base string) (string, error) {
	query := fmt.Sprintf("SELECT 1 FROM %s WHERE user_id = ? AND id = ?", table)
	candidate := base
	for suffix := 2; suffix <= 1000; suffix++ {
		var exists int
		err := tx.QueryRowContext(ctx, query, userID, candidate).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			return candidate, nil
		}
		if err != nil {
			return "", err
		}
		suffixText := "-" + strconv.Itoa(suffix)
		prefix := base
		if len(prefix)+len(suffixText) > maxSpaceIDLength {
			prefix = strings.TrimRight(prefix[:maxSpaceIDLength-len(suffixText)], "-")
		}
		candidate = prefix + suffixText
	}
	return "", ErrInvalid
}

const spaceNavigationSQL = `
	SELECT 'flags', '', '', '', '', '',
		EXISTS(SELECT 1 FROM flashcards WHERE user_id = ?)
			OR EXISTS(SELECT 1 FROM flashcard_pages WHERE user_id = ?),
		EXISTS(SELECT 1 FROM private_cards WHERE user_id = ?),
		0
	UNION ALL
	SELECT 'section', id, '', title, '', '', sort_order, revision, updated_at
	FROM space_sections
	WHERE user_id = ?
	UNION ALL
	SELECT 'page', id, coalesce(section_id, ''), title, description, icon, sort_order, revision, updated_at
	FROM space_pages
	WHERE user_id = ?`

func readSpaceNavigationState(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, userID string,
) (_ SpaceNavigation, hasFlashcards, hasPrivateCards bool, token string, err error) {
	rows, err := q.QueryContext(ctx, spaceNavigationSQL, userID, userID, userID, userID, userID)
	if err != nil {
		return SpaceNavigation{}, false, false, "", err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	sections := make([]SpaceSection, 0)
	pages := make([]SpacePageSummary, 0)
	for rows.Next() {
		var rowKind, id, sectionID, title, description, icon string
		var colA, colB, updatedAt int64
		if err := rows.Scan(&rowKind, &id, &sectionID, &title, &description, &icon, &colA, &colB, &updatedAt); err != nil {
			return SpaceNavigation{}, false, false, "", err
		}
		switch rowKind {
		case "flags":
			hasFlashcards = colA != 0
			hasPrivateCards = colB != 0
		case "section":
			sections = append(sections, SpaceSection{
				ID: id, Title: title, SortOrder: int(colA), Revision: colB, UpdatedAt: updatedAt,
			})
		case "page":
			pages = append(pages, SpacePageSummary{
				ID: id, SectionID: sectionID, Title: title, Description: description, Icon: icon,
				SortOrder: int(colA), Revision: colB, UpdatedAt: updatedAt,
			})
		}
	}
	if err := rows.Err(); err != nil {
		return SpaceNavigation{}, false, false, "", err
	}
	slices.SortFunc(sections, func(a, b SpaceSection) int {
		if c := cmp.Compare(a.SortOrder, b.SortOrder); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
	slices.SortFunc(pages, func(a, b SpacePageSummary) int {
		if c := cmp.Compare(a.SortOrder, b.SortOrder); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
	nav := SpaceNavigation{Sections: sections, Pages: pages}
	return nav, hasFlashcards, hasPrivateCards, spaceNavigationToken(nav, hasFlashcards, hasPrivateCards), nil
}

func spaceNavigationToken(nav SpaceNavigation, hasFlashcards, hasPrivateCards bool) string {
	var b strings.Builder
	b.WriteString("f=")
	b.WriteString(strconv.FormatBool(hasFlashcards))
	b.WriteString(";p=")
	b.WriteString(strconv.FormatBool(hasPrivateCards))
	b.WriteByte(';')
	for _, s := range nav.Sections {
		b.WriteString("s:")
		b.WriteString(s.ID)
		b.WriteByte(':')
		b.WriteString(strconv.Itoa(s.SortOrder))
		b.WriteByte(':')
		b.WriteString(strconv.FormatInt(s.Revision, 10))
		b.WriteByte(':')
		b.WriteString(strconv.FormatInt(s.UpdatedAt, 10))
		b.WriteByte(':')
		b.WriteString(s.Title)
		b.WriteByte('\x00')
	}
	for _, p := range nav.Pages {
		b.WriteString("p:")
		b.WriteString(p.ID)
		b.WriteByte(':')
		b.WriteString(p.SectionID)
		b.WriteByte(':')
		b.WriteString(strconv.Itoa(p.SortOrder))
		b.WriteByte(':')
		b.WriteString(strconv.FormatInt(p.Revision, 10))
		b.WriteByte(':')
		b.WriteString(strconv.FormatInt(p.UpdatedAt, 10))
		b.WriteByte(':')
		b.WriteString(p.Title)
		b.WriteByte(':')
		b.WriteString(p.Description)
		b.WriteByte(':')
		b.WriteString(p.Icon)
		b.WriteByte('\x00')
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])[:16]
}
