package storage

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"errors"
	"fmt"
	"testing"
	"universe-api/internal/statekey"
	"universe-api/internal/vaultenvelope"
)

func TestUniverseContentAndState(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	ctx := t.Context()
	owner := testOwner(t, store)
	item := Content{Kind: Trip, ID: "synthetic-trip", Body: []byte(`{"label":"Example"}`)}
	revision, err := store.PutContent(ctx, item)
	if err != nil || revision != 1 {
		t.Fatalf("initial revision = %d, err = %v", revision, err)
	}
	if _, err := store.PutContent(ctx, item); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate content: %v", err)
	}
	item.Revision = revision
	item.SortOrder = 2
	if revision, err := store.PutContent(ctx, item); err != nil || revision != 2 {
		t.Fatalf("updated revision = %d, err = %v", revision, err)
	}
	items, err := store.ListContent(ctx, Trip)
	if err != nil || len(items) != 1 || items[0].SortOrder != 2 {
		t.Fatalf("list content: %v", err)
	}
	item.Body = []byte("null")
	if _, err := store.PutContent(ctx, item); err == nil {
		t.Fatal("accepted non-object content")
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO document_aliases (user_id, legacy_key, document_id) VALUES ("+legacyOwnerID+", 'old', 'missing')"); err == nil {
		t.Fatal("accepted an orphan document alias")
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES ('plaintext', "+legacyOwnerID+", 1000)"); err == nil {
		t.Fatal("accepted a session value without a binary hash")
	}
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{"valid": true, "<invalid>": false}); err == nil {
		t.Fatal("accepted an invalid state patch")
	}
	if _, err := store.ChangeState(ctx, owner, nil, map[string]bool{"example": true, "пример": false}); err != nil {
		t.Fatal(err)
	}
	state, err := store.ReadState(ctx, owner.UserID)
	if err != nil || len(state.Values) != 2 || !state.Values["example"] || state.Values["пример"] {
		t.Fatalf("state patch: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM change_log", 4)
}

func TestStateLimitRollsBack(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	ctx := t.Context()
	owner := testOwner(t, store)
	patch := make(map[string]bool, statekey.MaxCount+1)
	for i := 0; i <= statekey.MaxCount; i++ {
		patch[fmt.Sprintf("key-%d", i)] = true
	}
	if _, err := store.ChangeState(ctx, owner, nil, patch); err == nil {
		t.Fatal("accepted a patch beyond the state limit")
	}
	tableCount(t, db, "SELECT count(*) FROM state_keys", 0)
	tableCount(t, db, "SELECT count(*) FROM change_log", 0)
}

func testOwner(t *testing.T, store *Universe) Request {
	t.Helper()
	userID, err := store.BindLegacyOwner(t.Context(), "owner@example.test")
	if err != nil {
		t.Fatal(err)
	}
	return Request{UserID: userID, Actor: "user"}
}

func testKey(t *testing.T, fill byte) cipher.AEAD {
	t.Helper()
	block, err := aes.NewCipher(bytes.Repeat([]byte{fill}, 32))
	if err != nil {
		t.Fatal(err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	return aead
}

func TestVaultEncryptionAndConflict(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	store := NewUniverse(db)
	ctx := t.Context()
	owner := testOwner(t, store)
	key := testKey(t, 1)
	const blob = `{"dk":"AAAAAAAA","ct":"synthetic"}`
	card := PrivateCard{ID: "encrypted", Kind: "pin", Fingerprint: "AAAAAAAA"}
	for rev := int64(0); rev < 3; rev++ {
		if revision, err := store.PutCard(ctx, owner.UserID, key, card, vaultenvelope.Document{Rev: rev, Blob: blob}); err != nil || revision != rev+1 {
			t.Fatalf("put rev %d: %v", rev, err)
		}
	}
	if _, err := store.PutCard(ctx, owner.UserID, key, card, vaultenvelope.Document{Rev: 1, Blob: blob}); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale revision: %v", err)
	}
	doc, err := store.ReadCard(ctx, owner.UserID, key, card)
	if err != nil || doc.Rev != 3 || doc.Blob != blob {
		t.Fatalf("read latest vault: %v", err)
	}
	if _, err := store.ReadCard(ctx, owner.UserID, testKey(t, 2), card); err == nil {
		t.Fatal("accepted wrong encryption key")
	}
	tableCount(t, db, "SELECT count(*) FROM private_cards WHERE revision=3 AND previous IS NOT NULL", 1)
}

func TestMCPScopeAndIdempotency(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, MCPSchema)
	store := NewMCP(db)
	ctx := t.Context()
	op := Operation{ID: "op1", PrincipalID: "example", Scope: "universe.content.read", IdempotencyKey: "key"}
	if _, err := store.ReserveOperation(ctx, op); !errors.Is(err, ErrScopeDenied) {
		t.Fatalf("ungranted operation: %v", err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO grants (principal_id, scope, granted_at) VALUES (?, ?, 1)", op.PrincipalID, op.Scope); err != nil {
		t.Fatal(err)
	}
	if id, err := store.ReserveOperation(ctx, op); err != nil || id != "op1" {
		t.Fatalf("first reservation: %v", err)
	}
	op.ID = "op2"
	if id, err := store.ReserveOperation(ctx, op); err != nil || id != "op1" {
		t.Fatalf("repeat reservation: %v", err)
	}
	op.RequestHash[0] = 1
	if _, err := store.ReserveOperation(ctx, op); !errors.Is(err, ErrConflict) {
		t.Fatalf("idempotency conflict: %v", err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE grants SET revoked_at = 2"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReserveOperation(ctx, op); !errors.Is(err, ErrScopeDenied) {
		t.Fatalf("revoked operation: %v", err)
	}
	tableCount(t, db, "SELECT count(*) FROM operations", 1)
	tableCount(t, db, "SELECT count(*) FROM audit_log", 3)
}
