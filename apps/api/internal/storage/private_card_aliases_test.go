package storage

import (
	"database/sql"
	"errors"
	"testing"
	"universe-api/internal/vaultenvelope"
)

func TestMigratedVaultKeepsSharedKeyAndReceivesQueuedFold(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	owner := testOwner(t, store)
	oldID := "11111111111111111111111111111111"
	commonID := "22222222222222222222222222222222"
	if _, err := db.ExecContext(ctx, `INSERT INTO private_cards(position,user_id,id,kind,fingerprint,revision,envelope)
		VALUES (0,?,?,'pin','BBBBBBBB',3,X'01'),(1,?,?,'device','AAAAAAAA',1,X'02')`, owner.UserID, oldID, owner.UserID, commonID); err != nil {
		t.Fatal(err)
	}
	if err := transact(ctx, db, func(tx *sql.Tx) error {
		request := Request{UserID: owner.UserID, Actor: "vault-migration"}
		if _, err := saveStateKey(ctx, tx, request, retiredVaultFoldKey, new(true), nil, nil); err != nil {
			return err
		}
		_, err := saveStateKey(ctx, tx, request, oldID, nil, new(true), nil)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{retiredVaultFoldKey: false}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "DROP TABLE private_card_aliases; DROP TABLE private_card_alias_migrations"); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	expectFold := func(want bool) {
		t.Helper()
		state, err := store.ReadState(ctx, owner.UserID)
		value, present := state.Values[oldID]
		if err != nil || !present || value != want {
			t.Fatalf("unexpected card fold: %v (%v), error %v", value, present, err)
		}
		if _, obsolete := state.Values[retiredVaultFoldKey]; obsolete {
			t.Fatal("obsolete fold key is still present")
		}
	}
	expectFold(false)
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{retiredVaultFoldKey: false, oldID: true}); err != nil {
		t.Fatal(err)
	}
	expectFold(true)
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{retiredVaultFoldKey: false}); err != nil {
		t.Fatal(err)
	}
	expectFold(false)

	cards, err := store.PrivateCards(ctx, owner.UserID)
	if err != nil || len(cards) != 2 || cards[0].ID != oldID || !cards[0].MigratedVault || cards[0].SeparateKey || cards[1].MigratedVault {
		t.Fatalf("migrated card ordering or flags changed: %+v (%v)", cards, err)
	}
	key := testKey(t, 1)
	card := PrivateCard{ID: "next", Kind: "pin", Fingerprint: "AAAAAAAA", PinSource: &PinSource{ID: oldID, Revision: 3}}
	if _, err := store.PutCard(ctx, owner.UserID, key, card, vaultenvelope.Document{Blob: `{"dk":"AAAAAAAA"}`}); err != nil {
		t.Fatalf("established key and migrated PIN should work together: %v", err)
	}
	card.ID, card.Fingerprint = "wrong-key", "BBBBBBBB"
	if _, err := store.PutCard(ctx, owner.UserID, key, card, vaultenvelope.Document{Blob: `{"dk":"BBBBBBBB"}`}); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected conflict for a different key: %v", err)
	}
	if err := store.DeleteCard(ctx, owner.UserID, cards[0], 3); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{retiredVaultFoldKey: true}); err != nil {
		t.Fatal(err)
	}
	expectFold(false)
}
