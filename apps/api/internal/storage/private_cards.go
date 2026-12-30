package storage

import (
	"context"
	"crypto/cipher"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"universe-api/internal/vaultenvelope"
)

type PrivateCard struct {
	vaultenvelope.Appearance
	ID            string     `json:"id"`
	Kind          string     `json:"kind"`
	PageID        string     `json:"pageId,omitempty"`
	Fingerprint   string     `json:"dk,omitempty"`
	SeparateKey   bool       `json:"separateKey,omitempty"`
	SeparatePin   bool       `json:"separatePin,omitempty"`
	MigratedVault bool       `json:"migratedVault,omitempty"`
	Revision      int64      `json:"rev,omitempty"`
	PinSource     *PinSource `json:"-"`
}

// PinSource identifies the exact envelope whose PIN was confirmed by the browser.
type PinSource struct {
	ID       string
	Revision int64
}

// Compare against the source in the INSERT itself to avoid a stale read/upgrade race.
const pinSourceMatches = `(NOT ? OR COALESCE((SELECT id || ':' || revision FROM private_cards
	WHERE user_id=? AND kind='pin' AND separate_pin=0 ORDER BY position LIMIT 1), '')=?)`

func pinSourceArgs(userID string, source *PinSource) []any {
	expected := ""
	if source != nil && source.ID != "" {
		expected = source.ID + ":" + strconv.FormatInt(source.Revision, 10)
	}
	return []any{source != nil, userID, expected}
}

// VaultFingerprint reads only the public device hint.
func VaultFingerprint(blob string) string {
	var hints struct {
		Device string `json:"dk"`
	}
	if json.Unmarshal([]byte(blob), &hints) != nil || len(hints.Device) != 8 {
		return ""
	}
	return hints.Device
}

// Only return the information needed to render closed cards and match imported keys.
func (u *Universe) PrivateCards(ctx context.Context, userID string) (_ []PrivateCard, err error) {
	rows, err := u.db.QueryContext(ctx, `SELECT id, kind, page_id, fingerprint, separate_key, separate_pin, name, icon, color, revision,
        id=coalesce((SELECT card_id FROM private_card_aliases a WHERE a.user_id=c.user_id),'')
        FROM private_cards c WHERE user_id=? ORDER BY position`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	cards := []PrivateCard{}
	for rows.Next() {
		var card PrivateCard
		if err := rows.Scan(&card.ID, &card.Kind, &card.PageID, &card.Fingerprint, &card.SeparateKey, &card.SeparatePin, &card.Name, &card.Icon, &card.Color, &card.Revision, &card.MigratedVault); err != nil {
			return nil, err
		}
		cards = append(cards, card)
	}
	return cards, rows.Err()
}

// VaultRevision checks only metadata. Empty/deleted vaults have no visible revision.
func (u *Universe) VaultRevision(ctx context.Context, userID string, card PrivateCard) (int64, error) {
	row := u.db.QueryRowContext(ctx, "SELECT revision FROM private_cards WHERE user_id=? AND id=? AND kind=?", userID, card.ID, card.Kind)
	var revision int64
	err := row.Scan(&revision)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return revision, err
}

func (u *Universe) ReadCard(ctx context.Context, userID string, key cipher.AEAD, card PrivateCard) (vaultenvelope.Document, error) {
	var raw []byte
	err := u.db.QueryRowContext(ctx, "SELECT envelope FROM private_cards WHERE user_id=? AND id=? AND kind=?", userID, card.ID, card.Kind).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return vaultenvelope.Document{}, nil
	}
	if err != nil {
		return vaultenvelope.Document{}, err
	}
	return vaultenvelope.Open(key, raw)
}

func (u *Universe) PutCard(ctx context.Context, userID string, key cipher.AEAD, card PrivateCard, doc vaultenvelope.Document) (int64, error) {
	doc.Rev++
	raw, err := vaultenvelope.Seal(key, doc)
	if err != nil {
		return 0, err
	}
	var result sql.Result
	if doc.Rev == 1 {
		// Two devices creating the first secret card concurrently must agree on the account key.
		args := []any{
			userID, card.ID, card.Kind, card.PageID, card.Fingerprint, raw, card.SeparateKey, card.SeparatePin, card.Name, card.Icon, card.Color,
			userID, card.ID, card.Kind == "markdown" || card.SeparateKey,
			userID, card.Fingerprint, card.Fingerprint,
		}
		result, err = u.db.ExecContext(ctx, `INSERT INTO private_cards(user_id,id,kind,page_id,fingerprint,revision,envelope,separate_key,separate_pin,name,icon,color)
			SELECT ?,?,?,?,?,1,?,?,?,?,?,? WHERE
			NOT EXISTS (SELECT 1 FROM deleted_private_cards WHERE user_id=? AND id=?) AND (? OR (
				coalesce((SELECT fingerprint FROM private_cards c WHERE user_id=? AND fingerprint<>'' AND separate_key=0
                    ORDER BY id=coalesce((SELECT card_id FROM private_card_aliases a WHERE a.user_id=c.user_id),''), position LIMIT 1),?)=?
			)) AND `+pinSourceMatches+` ON CONFLICT(user_id,id) DO NOTHING`, append(args, pinSourceArgs(userID, card.PinSource)...)...)
	} else {
		result, err = u.db.ExecContext(ctx, `UPDATE private_cards SET previous=envelope,envelope=?,revision=?,separate_pin=(separate_pin OR ?)
			WHERE user_id=? AND id=? AND kind=? AND fingerprint=? AND revision=?`, raw, doc.Rev, card.SeparatePin, userID, card.ID, card.Kind, card.Fingerprint, doc.Rev-1)
	}
	return doc.Rev, expectChange(result, err)
}

func (u *Universe) UpdateVaultAppearance(ctx context.Context, userID string, card PrivateCard) error {
	result, err := u.db.ExecContext(ctx, `UPDATE private_cards SET name=?, icon=?, color=? WHERE user_id=? AND id=? AND kind=?`,
		card.Name, card.Icon, card.Color, userID, card.ID, card.Kind)
	err = expectChange(result, err)
	if errors.Is(err, ErrConflict) {
		return ErrMissing
	}
	return err
}

func (u *Universe) DeleteCard(ctx context.Context, userID string, card PrivateCard, expected int64) error {
	return transact(ctx, u.db, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, `DELETE FROM private_cards
			WHERE user_id=? AND id=? AND kind=? AND revision=?`, userID, card.ID, card.Kind, expected)
		if err := expectChange(result, err); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO deleted_private_cards(user_id,id) VALUES (?,?)", userID, card.ID)
		return err
	})
}
