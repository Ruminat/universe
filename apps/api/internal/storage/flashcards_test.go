package storage

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestFlashcardUpgradeKeepsLegacyCards(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	if err := migrate(ctx, db, UniverseSchema, migrations); err != nil {
		t.Fatal(err)
	}
	textSchema := func(tx *sql.Tx) error {
		return migrateDirectory(ctx, tx, migrations, "migrations/flashcards", "flashcard_migrations")
	}
	if err := transact(ctx, db, textSchema); err != nil {
		t.Fatal(err)
	}
	var owner string
	if err := db.QueryRowContext(ctx, "SELECT id FROM users WHERE legacy_owner=1").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	addLegacy := func() {
		t.Helper()
		if _, err := db.ExecContext(ctx, "INSERT INTO flashcards(user_id, deck, front, back) VALUES (?, 'd', 'f', 'b')", owner); err != nil {
			t.Fatal(err)
		}
	}
	addLegacy()
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	if err := transact(ctx, db, textSchema); err != nil {
		t.Fatal(err)
	}
	addLegacy()
	page, err := NewUniverse(db).Flashcards(ctx, owner, FlashcardQuery{Limit: 12})
	if err != nil || len(page.Items) != 2 {
		t.Fatalf("missing legacy cards: %v, %v", page, err)
	}
	for _, card := range page.Items {
		if card.FlashcardText != (FlashcardText{"d", "f", "b"}) || !reflect.DeepEqual(card.FlashcardDetails, FlashcardDetails{}) {
			t.Fatalf("legacy card changed: %+v", card)
		}
	}
	study, err := NewUniverse(db).StudyFlashcards(ctx, owner, "", 12, 0, time.Now())
	if err != nil || study.NewCount != 2 || study.Due != 2 || len(study.Items) != 2 {
		t.Fatalf("legacy cards missing from study: %+v, %v", study, err)
	}
}

func TestFlashcardIntervals(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 1, 1, 7, 0, 0, 123000000, time.UTC)
	for i, step := range []struct {
		rating   string
		remember int
	}{
		{"again", 86400},
		{"remember", 600},
		{"remember", 86400},
		{"remember", 3 * 86400},
		{"remember", 7 * 86400},
		{"remember", 14 * 86400},
		{"again", 30 * 86400},
		{"remember", 86400},
		{"remember", 7 * 86400},
		{"remember", 14 * 86400},
	} {
		study, err := store.StudyFlashcards(ctx, owner.UserID, "", 1, 0, now)
		if err != nil || study.Due != 1 || study.NextDueAt != nil || len(study.Items) != 1 {
			t.Fatalf("step %d missing due card: %+v, %v", i, study, err)
		}
		card := study.Items[0]
		if card.ID != id || card.Revision != int64(i) || card.RememberSeconds != step.remember || card.AgainSeconds != 60 {
			t.Fatalf("step %d incorrect preview: %+v", i, card)
		}
		rev, err := store.ReviewFlashcard(ctx, owner, id, card.Revision, step.rating, now)
		if err != nil || rev != int64(i+1) {
			t.Fatalf("step %d review: %d, %v", i, rev, err)
		}
		interval := step.remember
		if step.rating == "again" {
			interval = 60
		}
		now = now.Add(time.Duration(interval) * time.Second)
		early := now.Add(-time.Millisecond)
		store = NewUniverse(db)
		study, err = store.StudyFlashcards(ctx, owner.UserID, "", 1, 0, early)
		if err != nil || study.Due != 0 || study.NewCount != 0 || len(study.Items) != 0 ||
			study.NextDueAt == nil || !study.NextDueAt.Equal(now) {
			t.Fatalf("step %d schedule: %+v, %v", i, study, err)
		}
		if _, err := store.ReviewFlashcard(ctx, owner, id, rev, "remember", early); !errors.Is(err, ErrConflict) {
			t.Fatalf("step %d accepted early review: %v", i, err)
		}
	}
	if rememberSeconds(365, false, false) != 365*86400 {
		t.Fatal("long-term interval exceeded the one-year cap")
	}
}

func TestFlashcardUndoDuringRecovery(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{FlashcardText: FlashcardText{"D", "F", "B"}})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 1, 1, 7, 0, 0, 0, time.UTC)
	// Existing mature schedule written before the recovery migration.
	_, err = db.ExecContext(ctx, `INSERT INTO flashcard_progress(card_id, revision, due_at, interval_days, again)
		VALUES (?, 8, ?, 30, 0)`, id, now.UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	revision := int64(8)
	for _, step := range []struct {
		key, rating string
		preview     int
		wait        time.Duration
	}{
		{"lapse", "again", 60 * daySeconds, time.Minute},
		{"short", "remember", daySeconds, 24 * time.Hour},
		{"mistake", "again", 15 * daySeconds, 0},
		{"correct", "remember", 15 * daySeconds, 15 * 24 * time.Hour},
		{"normal", "remember", 30 * daySeconds, 0},
	} {
		study, err := store.StudyFlashcards(ctx, owner.UserID, "", 1, 0, now)
		if err != nil || len(study.Items) != 1 || study.Items[0].New || study.Items[0].RememberSeconds != step.preview {
			t.Fatalf("%s: incorrect study %+v, %v", step.key, study, err)
		}
		owner.Key = step.key
		revision, err = store.ReviewFlashcard(ctx, owner, id, revision, step.rating, now)
		if err != nil {
			t.Fatal(err)
		}
		if step.key == "mistake" {
			owner.Key = "undo"
			revision, err = NewUniverse(db).UndoFlashcardReview(ctx, owner, id, revision, step.key)
			if err != nil {
				t.Fatal(err)
			}
		}
		now = now.Add(step.wait)
	}
}

func TestFlashcardQueueOrderAndScope(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	store := NewUniverse(schemaDB(t, UniverseSchema))
	owner := testOwner(t, store)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, card := range []struct {
		deck, front, rating string
		age                 time.Duration
	}{
		{"B", "new", "", 0},
		{"A", "due", "again", time.Minute},
		{"A", "future", "remember", 0},
		{"B", "oldest", "again", 2 * time.Minute},
		{"B", "sooner", "again", 0},
	} {
		id, err := store.CreateFlashcard(ctx, owner, FlashcardDraft{
			FlashcardText:   FlashcardText{card.deck, card.front, "answer"},
			FlashcardFields: FlashcardFields{Hint: "hint"},
		})
		if err != nil {
			t.Fatal(err)
		}
		if card.rating != "" {
			if _, err := store.ReviewFlashcard(ctx, owner, id, 0, card.rating, now.Add(-card.age)); err != nil {
				t.Fatal(err)
			}
		}
	}
	soon := now.Add(time.Minute)
	later := now.Add(24 * time.Hour)
	decks := []FlashcardDeck{
		{"A", FlashcardCounts{Total: 2, Due: 1, NextDueAt: &later}},
		{"B", FlashcardCounts{Total: 3, Due: 2, NewCount: 1, NextDueAt: &soon}},
	}
	for _, test := range []struct {
		deck   string
		limit  int
		want   FlashcardCounts
		fronts []string
	}{
		{"", 2, FlashcardCounts{Total: 5, Due: 3, NewCount: 1, NextDueAt: &soon}, []string{"oldest", "due"}},
		{"A", 30, decks[0].FlashcardCounts, []string{"due"}},
		{"B", 30, decks[1].FlashcardCounts, []string{"oldest", "new"}},
		{"B", 0, decks[1].FlashcardCounts, []string{}},
		{"unknown", 30, FlashcardCounts{}, []string{}},
	} {
		study, err := store.StudyFlashcards(ctx, owner.UserID, test.deck, test.limit, 0, now)
		if err != nil || !reflect.DeepEqual(study.Decks, decks) || !reflect.DeepEqual(study.FlashcardCounts, test.want) ||
			study.Items == nil || len(study.Items) != len(test.fronts) {
			t.Fatalf("study %q: %+v, %v", test.deck, study, err)
		}
		for i, front := range test.fronts {
			if card := study.Items[i]; card.Front != front || card.Hint != "hint" || (test.deck != "" && card.Deck != test.deck) {
				t.Fatalf("study %q unexpected item %d: %+v", test.deck, i, card)
			}
		}
	}
}

func TestFlashcardDetailsValidation(t *testing.T) {
	t.Parallel()
	for _, fields := range []FlashcardFields{
		{Accent: "url(https://example.invalid)"},
		{Pronunciation: strings.Repeat("ю", 121)},
		{Hint: strings.Repeat("a", 601)},
		{Note: strings.Repeat("a", 1201)},
		{Examples: []FlashcardExample{{Text: " "}}},
		{Examples: []FlashcardExample{{Text: "Sentence.", Highlight: "sentence"}}},
		{Examples: []FlashcardExample{{Text: "Sentence.", Translation: strings.Repeat("a", 601)}}},
		{Examples: []FlashcardExample{{Text: "1"}, {Text: "2"}, {Text: "3"}, {Text: "4"}, {Text: "5"}, {Text: "6"}}},
	} {
		if !errors.Is(fields.validate(), ErrInvalid) {
			t.Fatalf("accepted invalid fields %+v", fields)
		}
	}
}

func TestFlashcardImageValidation(t *testing.T) {
	t.Parallel()
	var good, large bytes.Buffer
	if err := jpeg.Encode(&good, image.NewGray(image.Rect(0, 0, 1, 1)), nil); err != nil {
		t.Fatal(err)
	}
	if err := png.Encode(&large, image.NewGray(image.Rect(0, 0, 1601, 1))); err != nil {
		t.Fatal(err)
	}
	encode := base64.StdEncoding.EncodeToString
	valid := FlashcardUpload{FlashcardImageDescription: FlashcardImageDescription{Alt: "Image"}, Base64: encode(good.Bytes())}
	if info, data, err := valid.decode(); err != nil || info.Width != 1 || info.Height != 1 || !bytes.Equal(data, good.Bytes()) {
		t.Fatal("rejected a valid JPEG")
	}
	for name, edit := range map[string]func(*FlashcardUpload){
		"missing alt":  func(image *FlashcardUpload) { image.Alt = " " },
		"invalid side": func(image *FlashcardUpload) { image.Side = "both" },
		"too wide":     func(image *FlashcardUpload) { image.Base64 = encode(large.Bytes()) },
		"too large":    func(image *FlashcardUpload) { image.Base64 = encode(append(good.Bytes(), make([]byte, 96<<10)...)) },
		"truncated":    func(image *FlashcardUpload) { image.Base64 = encode(good.Bytes()[:good.Len()-5]) },
		"svg":          func(image *FlashcardUpload) { image.Base64 = encode([]byte("<svg></svg>")) },
		"url":          func(image *FlashcardUpload) { image.Base64 = "https://example.invalid/image.png" },
		"data url":     func(image *FlashcardUpload) { image.Base64 = "data:image/jpeg;base64," + valid.Base64 },
	} {
		upload := valid
		edit(&upload)
		if _, _, err := upload.decode(); !errors.Is(err, ErrInvalid) {
			t.Errorf("accepted image with %s", name)
		}
	}
}
