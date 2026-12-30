package storage

import (
	"errors"
	"testing"
	"universe-api/internal/vaultenvelope"
)

func TestPrivateCardsConcurrentCreationUsesOneDeviceKey(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store).UserID
	key := testKey(t, 1)
	first := PrivateCard{ID: "11111111111111111111111111111111", Kind: "device", Fingerprint: "AAAAAAAA"}
	second := PrivateCard{ID: "22222222222222222222222222222222", Kind: "device", Fingerprint: "BBBBBBBB"}
	result := make(chan error, 2)
	start := make(chan struct{})
	for _, card := range []PrivateCard{first, second} {
		go func() {
			<-start
			_, err := store.PutCard(t.Context(), owner, key, card, vaultenvelope.Document{Blob: `{"dk":"` + card.Fingerprint + `","v":2}`})
			result <- err
		}()
	}
	close(start)
	var succeeded, conflicted int
	for range 2 {
		switch err := <-result; {
		case err == nil:
			succeeded++
		case errors.Is(err, ErrConflict):
			conflicted++
		default:
			t.Errorf("unexpected write error: %v", err)
		}
	}
	if succeeded != 1 || conflicted != 1 {
		t.Fatalf("got %d successful writes and %d conflicts", succeeded, conflicted)
	}
	cards, err := store.PrivateCards(t.Context(), owner)
	if err != nil || len(cards) != 1 {
		t.Fatalf("got %v cards, err = %v", cards, err)
	}
}

func TestPrivateCardChecksRevisionAndKeepsPreviousEnvelope(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	ctx := t.Context()
	owner := testOwner(t, store).UserID
	key := testKey(t, 1)
	card := PrivateCard{ID: "11111111111111111111111111111111", Kind: "markdown"}
	if rev, err := store.PutCard(ctx, owner, key, card, vaultenvelope.Document{Blob: "**first**"}); rev != 1 || err != nil {
		t.Fatalf("create revision = %d, err = %v", rev, err)
	}
	if rev, err := store.PutCard(ctx, owner, key, card, vaultenvelope.Document{Rev: 1, Blob: "**second**"}); rev != 2 || err != nil {
		t.Fatalf("update revision = %d, err = %v", rev, err)
	}
	if _, err := store.PutCard(ctx, owner, key, card, vaultenvelope.Document{Rev: 1, Blob: "stale"}); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale update: %v", err)
	}
	doc, err := store.ReadCard(ctx, owner, key, card)
	if want := (vaultenvelope.Document{Rev: 2, Blob: "**second**"}); err != nil || doc != want {
		t.Fatalf("current document = %+v, err = %v", doc, err)
	}
	var raw []byte
	if err := db.QueryRowContext(ctx, "SELECT previous FROM private_cards WHERE user_id = ? AND id = ?", owner, card.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	previous, err := vaultenvelope.Open(key, raw)
	if want := (vaultenvelope.Document{Rev: 1, Blob: "**first**"}); err != nil || previous != want {
		t.Fatalf("previous document = %+v, err = %v", previous, err)
	}
}

func TestSeparateKeyAndPinAreNeverSelectedAsDefaults(t *testing.T) {
	t.Parallel()
	store := NewUniverse(schemaDB(t, UniverseSchema))
	ctx := t.Context()
	owner := testOwner(t, store).UserID
	key := testKey(t, 1)
	separate := PrivateCard{ID: "independent", Kind: "pin", Fingerprint: "AAAAAAAA", SeparateKey: true, SeparatePin: true}
	if _, err := store.PutCard(ctx, owner, key, separate, vaultenvelope.Document{Blob: `{"dk":"AAAAAAAA"}`}); err != nil {
		t.Fatal(err)
	}
	cards, err := store.PrivateCards(ctx, owner)
	if err != nil || len(cards) != 1 || !cards[0].SeparateKey || !cards[0].SeparatePin {
		t.Fatalf("independent metadata: %v %v", cards, err)
	}
	common := PrivateCard{ID: "common", Kind: "pin", Fingerprint: "BBBBBBBB", PinSource: &PinSource{}}
	if _, err := store.PutCard(ctx, owner, key, common, vaultenvelope.Document{Blob: `{"dk":"BBBBBBBB"}`}); err != nil {
		t.Fatal(err)
	}
	stale := PrivateCard{
		ID: "next", Kind: "pin", Fingerprint: "BBBBBBBB",
		PinSource: &PinSource{ID: common.ID, Revision: 1},
	}
	common.SeparatePin = true
	if _, err := store.PutCard(ctx, owner, key, common, vaultenvelope.Document{Rev: 1, Blob: `{"dk":"BBBBBBBB"}`}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PutCard(ctx, owner, key, stale, vaultenvelope.Document{Blob: `{"dk":"BBBBBBBB"}`}); !errors.Is(err, ErrConflict) {
		t.Fatalf("outdated PIN confirmation: %v", err)
	}
	stale.PinSource = &PinSource{}
	if _, err := store.PutCard(ctx, owner, key, stale, vaultenvelope.Document{Blob: `{"dk":"BBBBBBBB"}`}); err != nil {
		t.Fatal(err)
	}
}

func TestDeletedPrivateCardIDCannotBeReused(t *testing.T) {
	t.Parallel()
	store := NewUniverse(schemaDB(t, UniverseSchema))
	ctx := t.Context()
	owner := testOwner(t, store).UserID
	key := testKey(t, 1)
	card := PrivateCard{ID: "note", Kind: "markdown"}
	doc := vaultenvelope.Document{Blob: "Текст"}
	if _, err := store.PutCard(ctx, owner, key, card, doc); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteCard(ctx, owner, card, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PutCard(ctx, owner, key, card, doc); !errors.Is(err, ErrConflict) {
		t.Fatalf("deleted ID was reused: %v", err)
	}
	card.ID = "copy"
	if _, err := store.PutCard(ctx, owner, key, card, doc); err != nil {
		t.Fatal(err)
	}
}

func TestOnlyFirstSharedPinSourceIsValid(t *testing.T) {
	t.Parallel()
	store := NewUniverse(schemaDB(t, UniverseSchema))
	ctx := t.Context()
	user := testOwner(t, store).UserID
	key := testKey(t, 3)
	doc := vaultenvelope.Document{Blob: `{"dk":"AAAAAAAA"}`}
	card := PrivateCard{ID: "first", Kind: "pin", Fingerprint: "AAAAAAAA", PinSource: &PinSource{}}
	if _, err := store.PutCard(ctx, user, key, card, doc); err != nil {
		t.Fatal(err)
	}
	card.ID = "second"
	card.PinSource = &PinSource{ID: "first", Revision: 1}
	if _, err := store.PutCard(ctx, user, key, card, doc); err != nil {
		t.Fatalf("cannot use the first shared PIN: %v", err)
	}
	card.ID = "third"
	card.PinSource.ID = "second"
	if _, err := store.PutCard(ctx, user, key, card, doc); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected conflict for a different PIN source for the second card: %v", err)
	}
}
