package storage

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
	"universe-api/internal/vaultenvelope"
)

func writeInput(t *testing.T, root, path, payload string) {
	t.Helper()
	dest := filepath.Join(root, path)
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, []byte(payload), 0o600); err != nil {
		t.Fatal(err)
	}
}

func syntheticSessionHash() string {
	h := hmac.New(sha256.New, []byte("synthetic-key-not-used-for-any-real-account"))
	h.Write([]byte("synthetic-token"))
	return hex.EncodeToString(h.Sum(nil))
}

func sampleImport(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	for filename, content := range map[string]string{
		"data/billing.json":    `{"summary":"example"}`,
		"data/catalog.json":    `[{"entries":[],"title":"example"}]`,
		"data/docs.json":       `{"files":[{"path":"example.pdf","size":10,"sigs":["example.sig"]},{"path":"copy.pdf","size":10,"sigs":["copy.sig"],"same":["old.pdf"]}],"source":"example"}`,
		"data/docs-links.json": `{"example.pdf":{"path":"renamed.pdf","url":"https://example.invalid/doc"},"copy.pdf":{"path":null,"duplicateOf":"example.pdf"},"example.sig":"https://example.invalid/signature","copy.sig":{"path":null,"duplicateOf":"example.sig"}}`,
		"data/docs-meta.json":  `{"example.pdf":{"date":"2026-01","title":"example"},"copy.pdf":{"date":null}}`,
		"data/medicine.json":   `{"labs":[{"value":9007199254740993.1}]}`,
		"data/naming.json":     `{"rules":[]}`,
		"data/politics.json":   `{"sections":[]}`,
		"data/travel.json":     `[{"id":"example-trip","from":"2026-09","to":null,"items":[{"kind":"event","name":"example"},{"kind":"event","name":"example"}]}]`,
		"inline/example.astro": "<p>Example owner note</p>\n",
		"server/state.json":    `{"fold.example":true,"fold.removed":false}`,
		"server/auth.json":     fmt.Sprintf(`{"sessions":{%q:"2026-11-26T05:20:10.123456789+03:00"},"challenge":{},"sends":["2026-11-25T01:00:00.001Z"]}`, syntheticSessionHash()),
		"server/vault.key":     hex.EncodeToString(bytes.Repeat([]byte{1}, 32)),
	} {
		writeInput(t, root, filename, content)
	}
	writeSyntheticVault(t, root, 1, true)
	writeSyntheticVault(t, root, 2, false)
	return root
}

func writeSyntheticVault(t *testing.T, root string, revision int64, previous bool) {
	t.Helper()
	raw, err := vaultenvelope.Seal(testKey(t, 1), vaultenvelope.Document{Rev: revision, Blob: `{"dk":"AAAAAAAA","ct":"synthetic"}`, Appearance: &vaultenvelope.Appearance{Name: "Imported", Icon: "folder"}})
	if err != nil {
		t.Fatal(err)
	}
	path := "server/vault.enc"
	if previous {
		path += ".prev"
	}
	writeInput(t, root, path, string(raw))
}

func loadSample(t *testing.T, root string) *ImportSnapshot {
	t.Helper()
	input, err := LoadImport(root)
	if err != nil {
		t.Fatal(err)
	}
	return input
}

func TestImportDeletedFileVaultPreservesRevision(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	key := testKey(t, 1)
	raw, err := vaultenvelope.Seal(key, vaultenvelope.Document{Rev: 3})
	if err != nil {
		t.Fatal(err)
	}
	writeInput(t, root, "server/vault.enc", string(raw))
	// The historical file writer removed .prev before committing a deletion.
	// A second envelope here is a malformed snapshot, even with adjacent revisions.
	writeSyntheticVault(t, root, 2, true)
	if _, err := LoadImport(root); err == nil {
		t.Fatal("accepted a deletion with a previous envelope")
	}
	if err := os.Remove(filepath.Join(root, "server/vault.enc.prev")); err != nil {
		t.Fatal(err)
	}
	db := schemaDB(t, UniverseSchema)
	ctx := t.Context()
	if err := ApplyImport(ctx, db, loadSample(t, root), ""); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM private_cards", 0)
	snapshot, err := VerifyImport(ctx, db)
	if err != nil || len(snapshot.vault) != 1 || !snapshot.vault[0].Deleted || snapshot.vault[0].Revision != 3 {
		t.Fatalf("deletion marker: %v", err)
	}
}

func TestImportRepeatDeltaAndRestore(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	first := loadSample(t, root)
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	if err := ApplyImport(ctx, db, first, ""); err != nil {
		t.Fatal(err)
	}
	if err := ApplyImport(ctx, db, first, ""); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM change_log", first.Counts(time.Now()).Content+4)
	tableCount(t, db, "SELECT count(DISTINCT document_id) FROM document_aliases", 1)
	tableCount(t, db, "SELECT count(*) FROM document_aliases", 3)
	tableCount(t, db, "SELECT count(*) FROM content_items WHERE kind = 'event'", 2)
	var expiryNanos int
	if err := db.QueryRowContext(ctx, "SELECT expires_nanos FROM auth_sessions WHERE hex(token_hash) = upper(?)", syntheticSessionHash()).Scan(&expiryNanos); err != nil || expiryNanos != 123456789 {
		t.Fatalf("legacy session hash and expiration: %v", err)
	}
	if first.Counts(time.Date(2026, 11, 26, 2, 20, 10, 0, time.UTC)).ActiveSessions != 1 ||
		first.Counts(time.Date(2026, 11, 26, 2, 20, 10, 123456789, time.UTC)).ExpiredSessions != 1 {
		t.Fatal("session expiry semantics changed")
	}
	const otherID = "eb32119fabec491f9c0bc48d035ee690"
	if _, err := db.ExecContext(ctx, "INSERT INTO users(id, email) VALUES (?, 'other@example.test')", otherID); err != nil {
		t.Fatal(err)
	}
	var documentID string
	if err := db.QueryRowContext(ctx, "SELECT document_id FROM document_aliases LIMIT 1").Scan(&documentID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO document_aliases(user_id, legacy_key, document_id) VALUES (?, 'wrong-owner.pdf', ?)",
		otherID, documentID); err == nil {
		t.Fatal("accepted an alias for a different account's document")
	}
	store := NewUniverse(db)
	otherRevision, err := store.ChangeContent(ctx, Request{UserID: otherID, Actor: "user", Key: "other-edit", Fingerprint: "other-fingerprint"},
		Document, documentID, 0, nil, func(json.RawMessage) (json.RawMessage, error) {
			return json.RawMessage(`{"title":"Other account"}`), nil
		})
	if err != nil {
		t.Fatal(err)
	}
	otherHash := bytes.Repeat([]byte{7}, 32)
	expiry := time.Now().Add(time.Hour).Unix()
	if _, err := db.ExecContext(ctx, "INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)",
		otherHash, otherID, expiry); err != nil {
		t.Fatal(err)
	}
	otherStateRevision, err := store.ChangeState(ctx, Request{UserID: otherID, Actor: "user"}, nil,
		map[string]bool{"fold.example": true, "fold.removed": true})
	if err != nil {
		t.Fatal(err)
	}
	key := testKey(t, 1)
	otherCard := PrivateCard{ID: first.importedCardID(), Kind: "markdown"}
	if _, err := store.PutCard(ctx, otherID, key, otherCard, vaultenvelope.Document{Blob: "synthetic-other-vault"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO import_sources(user_id, path, data) VALUES (?, 'inline/example.astro', ?)",
		otherID, []byte("<p>Other account archive</p>")); err != nil {
		t.Fatal(err)
	}
	writeInput(t, root, "server/state.json", `{"fold.example":false,"fold.new":true}`)
	writeInput(t, root, "server/auth.json", `{"sessions":{},"challenge":{},"sends":[]}`)
	prior := filepath.Join(root, "server/vault.enc.prev")
	if err := os.Rename(filepath.Join(root, "server/vault.enc"), prior); err != nil {
		t.Fatal(err)
	}
	writeSyntheticVault(t, root, 3, false)
	next := loadSample(t, root)
	if err := ApplyImport(ctx, db, next, ""); err == nil {
		t.Fatal("baseline unexpectedly replaced a different receipt")
	}
	if err := ApplyImport(ctx, db, next, first.Fingerprint()); err != nil {
		t.Fatal(err)
	}
	if err := ApplyImport(ctx, db, next, first.Fingerprint()); err != nil {
		t.Fatal("delta retry:", err)
	}
	if err := ApplyImport(ctx, db, first, next.Fingerprint()); err == nil {
		t.Fatal("stale Vault delta succeeded")
	}
	tableCount(t, db, "SELECT count(*) FROM change_log WHERE operation = 'delete'", 1)
	tableCount(t, db, "SELECT count(*) FROM auth_sessions WHERE user_id = "+legacyOwnerID, 0)
	otherDoc, err := store.ContentItem(ctx, otherID, Document, documentID)
	if err != nil || otherDoc.Revision != otherRevision || string(otherDoc.Body) != `{"title":"Other account"}` {
		t.Fatal("owner import changed another account's document")
	}
	if userID, err := store.SessionUserID(ctx, hex.EncodeToString(otherHash), time.Now()); err != nil || userID != otherID {
		t.Fatal("owner import changed another account's session")
	}
	otherState, err := store.ReadState(ctx, otherID)
	if err != nil || otherState.Revision != otherStateRevision || len(otherState.Values) != 2 ||
		!otherState.Values["fold.example"] || !otherState.Values["fold.removed"] {
		t.Fatal("owner import changed another account's state")
	}
	otherVault, err := store.ReadCard(ctx, otherID, key, otherCard)
	if err != nil || otherVault.Rev != 1 || otherVault.Blob != "synthetic-other-vault" {
		t.Fatal("owner import changed another account's Vault")
	}
	if source, err := store.InlineSource(ctx, otherID, "inline/example.astro"); err != nil || source != "<p>Other account archive</p>" {
		t.Fatal("owner import changed another account's archive")
	}
	restored, err := VerifyImport(ctx, db)
	if err != nil || restored.Fingerprint() != next.Fingerprint() {
		t.Fatalf("target mismatch: %v", err)
	}
	dest := filepath.Join(t.TempDir(), "restore")
	if err := RestoreImport(restored, dest); err != nil {
		t.Fatal(err)
	}
	writeInput(t, dest, "server/vault.key", hex.EncodeToString(bytes.Repeat([]byte{1}, 32)))
	reloaded := loadSample(t, dest)
	if reloaded.Fingerprint() != next.Fingerprint() {
		t.Fatal("restore changed snapshot")
	}
}

func TestImportRejectsInvalidInputs(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ path, body string }{
		{"data/docs-links.json", `{"copy.pdf":{"duplicateOf":"example.pdf"},"example.pdf":{"duplicateOf":"copy.pdf"}}`},
		{"data/docs-links.json", `{"copy.pdf":{"duplicateOf":"absent.pdf"}}`},
		{"data/travel.json", `[{"id":"x","items":[]},{"id":"x","items":[]}]`},
		{"data/naming.json", `{"rules":[],"rules":[]}`},
		{"server/state.json", `{"fold.example":null}`},
		{"server/vault.enc", "corrupt"},
	} {
		t.Run(tc.path, func(t *testing.T) {
			root := sampleImport(t)
			writeInput(t, root, tc.path, tc.body)
			if _, err := LoadImport(root); err == nil {
				t.Fatal("invalid source was accepted")
			}
		})
	}
}

func TestImportGuardsUnauditedTargetChanges(t *testing.T) {
	t.Parallel()
	s := loadSample(t, sampleImport(t))
	db := schemaDB(t, UniverseSchema)
	ctx := t.Context()
	if err := ApplyImport(ctx, db, s, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE state_keys SET value = 0 WHERE key = 'fold.example'"); err != nil {
		t.Fatal(err)
	}
	if _, err := VerifyImport(ctx, db); err == nil {
		t.Fatal("untracked mutation was not detected")
	}
	if err := ApplyImport(ctx, db, s, s.Fingerprint()); err == nil {
		t.Fatal("retry would overwrite untracked mutation")
	}
}

func TestImportRejectsMissingCatalogEntries(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	for _, group := range []string{`{}`, `{"entries":null}`, `{"entries":{}}`} {
		writeInput(t, root, "data/catalog.json", "["+group+"]")
		if _, err := LoadImport(root); err == nil {
			t.Fatal("accepted a catalog group without an entries array")
		}
	}
}

func TestCatalogValidationMatchesLegacySummary(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	db := schemaDB(t, UniverseSchema)
	u := indexOwner(t, db)
	for _, tc := range []struct {
		name, group string
		valid       bool
	}{
		{"empty", `{"entries":[]}`, true},
		{"full", `{"title":"G","entries":[{"id":"a","title":"A","specs":[{"label":"Size","value":"1"}],"source":{"label":"Site","url":"https://example.test"}},{"id":"b","title":"B","source":null}]}`, true},
		{"wrong case", `{"Entries":[]}`, false},
		{"group title type", `{"entries":[],"title":{}}`, false},
		{"blank id", `{"entries":[{"id":"\t","title":"A"}]}`, false},
		{"null entry", `{"entries":[null]}`, false},
		{"primitive entry", `{"entries":["wrong"]}`, false},
		{"missing id", `{"entries":[{"ID":"a","title":"A"}]}`, false},
		{"no title", `{"entries":[{"id":"a"}]}`, false},
		{"duplicate", `{"entries":[{"id":"a","title":"A"},{"id":"a","title":"B"}]}`, false},
		{"specs object", `{"entries":[{"id":"a","title":"A","specs":{}}]}`, false},
		{"null specs", `{"entries":[{"id":"a","title":"A","specs":null}]}`, false},
		{"invalid spec", `{"entries":[{"id":"a","title":"A","specs":["wrong"]}]}`, false},
		{"null label", `{"entries":[{"id":"a","title":"A","specs":[{"label":null,"value":"1"}]}]}`, false},
		{"invalid source", `{"entries":[{"id":"a","title":"A","source":{}}]}`, false},
		{"optional string", `{"entries":[{"id":"a","title":"A","summary":{}}]}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writeInput(t, root, "data/catalog.json", "["+tc.group+"]")
			_, err := LoadImport(root)
			if (err == nil) != tc.valid {
				t.Fatalf("import validity: %v", err)
			}
			execIndexSQL(t, db, "REPLACE INTO content_items VALUES(?, 'catalog','group',0,?,1)", u, tc.group)
			if got := readSummary(t, db, u)[Catalog]; got.Invalid == tc.valid || got.Count != 1 {
				t.Fatalf("unexpected legacy catalog summary: %+v", got)
			}
			if err := VerifyContentIndex(t.Context(), db); err != nil {
				t.Fatal(err)
			}
		})
	}
	execIndexSQL(t, db, "DELETE FROM content_items WHERE kind='catalog'")
	if readSummary(t, db, u)[Catalog].Invalid {
		t.Fatal("deleted malformed group still marks catalog invalid")
	}
}

func TestTripImportRequiresCanonicalIdentityAndItems(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	for _, trips := range []string{
		`[{"ID":"first","items":[]},{"ID":"second","items":[]}]`,
		`[{"id":"first","Items":[]}]`,
		`[{"id":"first","items":[{"Kind":"other"}]}]`,
	} {
		writeInput(t, root, "data/travel.json", trips)
		if _, err := LoadImport(root); err == nil {
			t.Fatalf("accepted noncanonical trips: %s", trips)
		}
	}
}

func TestVerifyImportDetectsDerivedIndexDrift(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	ctx := t.Context()
	snapshot := loadSample(t, sampleImport(t))
	if err := ApplyImport(ctx, db, snapshot, ""); err != nil {
		t.Fatal(err)
	}
	execIndexSQL(t, db, "UPDATE content_kind_summary SET item_count=item_count+1 WHERE kind='document'")
	if _, err := VerifyImport(ctx, db); err == nil {
		t.Fatal("verified corrupted summary")
	}
	if err := ApplyImport(ctx, db, snapshot, ""); err == nil {
		t.Fatal("repeat import accepted corrupted summary")
	}
}

func TestImportedVaultIsAnOrdinaryPinCard(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	writeInput(t, root, "server/state.json", `{"secrets":false,"fold.example":true}`)
	snapshot := loadSample(t, root)
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	if err := ApplyImport(ctx, db, snapshot, ""); err != nil {
		t.Fatal(err)
	}
	store := NewUniverse(db)
	var userID string
	if err := db.QueryRowContext(ctx, "SELECT "+legacyOwnerID).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	list, err := store.PrivateCards(ctx, userID)
	if err != nil || len(list) != 1 {
		t.Fatalf("private cards: %v", err)
	}
	card := list[0]
	if card.ID != snapshot.importedCardID() || card.Kind != "pin" || card.Revision != 2 || card.Fingerprint != "AAAAAAAA" || card.Name != "Imported" || card.Icon != "folder" || card.SeparateKey || card.SeparatePin {
		t.Fatal("card metadata changed")
	}
	state, err := store.ReadState(ctx, userID)
	if value, ok := state.Values[card.ID]; err != nil || !ok || value || len(state.Values) != 2 || !state.Values["fold.example"] {
		t.Fatalf("card fold state: %v", err)
	}
	doc, err := store.ReadCard(ctx, userID, testKey(t, 1), card)
	if err != nil || doc.Blob != `{"dk":"AAAAAAAA","ct":"synthetic"}` || doc.Rev != 2 {
		t.Fatalf("imported card cannot be opened: %v", err)
	}
	for _, assignment := range []string{"name='changed'", "fingerprint='BBBBBBBB'", "separate_pin=1", "previous=NULL"} {
		if _, err := db.ExecContext(ctx, "UPDATE private_cards SET "+assignment); err != nil {
			t.Fatal(err)
		}
		if _, err := VerifyImport(ctx, db); err == nil {
			t.Fatalf("verification ignored %s", assignment)
		}
		if _, err := db.ExecContext(ctx, "UPDATE private_cards SET name='Imported',fingerprint='AAAAAAAA',separate_pin=0,previous=?", snapshot.vault[0].Envelope); err != nil {
			t.Fatal(err)
		}
	}
}

func TestImportWithoutSecretCardNeedsNoWrappingKey(t *testing.T) {
	t.Parallel()
	root := sampleImport(t)
	for _, path := range []string{"vault.enc", "vault.enc.prev", "vault.key"} {
		if err := os.Remove(filepath.Join(root, "server", path)); err != nil {
			t.Fatal(err)
		}
	}
	db := schemaDB(t, UniverseSchema)
	if err := ApplyImport(t.Context(), db, loadSample(t, root), ""); err != nil {
		t.Fatal(err)
	}
	tableCount(t, db, "SELECT count(*) FROM private_cards", 0)
}
