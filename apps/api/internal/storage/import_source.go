package storage

import (
	"bytes"
	"cmp"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"universe-api/internal/statekey"
	"universe-api/internal/vaultenvelope"
)

type inputSource struct {
	Path string
	Data []byte
}

type documentAlias struct {
	Key string
	ID  string
}

// A file snapshot can contain the current PIN card and one previous revision.
// Only the current revision has public card metadata.
type importVault struct {
	Revision    int64
	Envelope    []byte
	Deleted     bool   `json:",omitempty"`
	Fingerprint string `json:",omitempty"`
	Name        string `json:",omitempty"`
	Icon        string `json:",omitempty"`
}

// A stable id keeps retries and runtime deltas on the same card. The static
// input is immutable throughout a verified import, including restore.
func (s *ImportSnapshot) importedCardID() string {
	return digestJSON(s.static)[:32]
}

type LoginChallenge struct {
	ID       string    `json:"id"`
	Hash     string    `json:"hash"`
	Expires  time.Time `json:"expires"`
	Attempts int       `json:"attempts"`
}

type AuthState struct {
	Sessions  map[string]time.Time `json:"sessions"`
	Challenge LoginChallenge       `json:"challenge"`
	Sends     []time.Time          `json:"sends"`
}

type importStatic struct {
	Sources []inputSource
	Content []Content
	Aliases []documentAlias
}

// ImportSnapshot holds validated private data for one point-in-time import.
type ImportSnapshot struct {
	static importStatic
	state  map[string]bool
	auth   AuthState
	vault  []importVault
}

type ImportCounts struct {
	Sources         int `json:"sources"`
	Documents       int `json:"documents"`
	DocumentAliases int `json:"document_aliases"`
	Trips           int `json:"trips"`
	Events          int `json:"events"`
	Content         int `json:"content"`
	StateKeys       int `json:"state_keys"`
	ActiveSessions  int `json:"active_sessions"`
	ExpiredSessions int `json:"expired_sessions"`
	VaultRevisions  int `json:"vault_revisions"`
}

func (s *ImportSnapshot) Counts(at time.Time) ImportCounts {
	report := ImportCounts{
		Sources: len(s.static.Sources), Content: len(s.static.Content), DocumentAliases: len(s.static.Aliases),
		StateKeys: len(s.state), VaultRevisions: len(s.vault),
	}
	for _, row := range s.static.Content {
		switch row.Kind {
		case Document:
			report.Documents++
		case Trip:
			report.Trips++
		case Event:
			report.Events++
		}
	}
	for _, expiry := range s.auth.Sessions {
		if expiry.After(at) {
			report.ActiveSessions++
		} else {
			report.ExpiredSessions++
		}
	}
	return report
}

var sourceFiles = []string{
	"billing.json", "catalog.json", "docs-links.json", "docs-meta.json", "docs.json",
	"medicine.json", "naming.json", "politics.json", "travel.json",
}

func (s *ImportSnapshot) Fingerprint() string {
	return digestJSON(struct {
		Static importStatic
		State  map[string]bool
		Auth   AuthState
		Vault  []importVault
	}{s.static, s.state, s.auth, s.vault})
}

func digestJSON(value any) string {
	data, err := json.Marshal(value)
	if err != nil {
		// All fingerprint inputs have already passed JSON validation.
		panic("validated import data is not serializable")
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func readImportFile(dir, path string) (_ []byte, err error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, errors.New("unable to open snapshot root")
	}
	defer func() {
		if closeErr := root.Close(); closeErr != nil {
			err = errors.Join(err, errors.New("unable to close snapshot root"))
		}
	}()
	filename := filepath.FromSlash(path)
	info, err := root.Lstat(filename)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 8<<20 {
		return nil, errors.New("missing or invalid import file")
	}
	data, err := root.ReadFile(filename)
	if err != nil {
		return nil, errors.New("unable to read import file")
	}
	return data, nil
}

// ValidJSON rejects duplicate object fields as well as malformed JSON.
func ValidJSON(raw []byte) bool {
	_, err := canonicalJSON(raw)
	return err == nil
}

func canonicalJSON(raw []byte) ([]byte, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	value, err := jsonValue(dec)
	if err != nil {
		return nil, err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return nil, errors.New("extra input after JSON value")
	}
	return json.Marshal(value)
}

func jsonValue(dec *json.Decoder) (any, error) {
	token, err := dec.Token()
	if err != nil {
		return nil, err
	}
	switch token {
	case json.Delim('{'):
		object := map[string]any{}
		for dec.More() {
			keyToken, err := dec.Token()
			if err != nil {
				return nil, err
			}
			key, ok := keyToken.(string)
			if _, exists := object[key]; !ok || exists {
				return nil, errors.New("invalid or duplicate JSON key")
			}
			value, err := jsonValue(dec)
			if err != nil {
				return nil, err
			}
			object[key] = value
		}
		_, err := dec.Token()
		return object, err
	case json.Delim('['):
		items := []any{}
		for dec.More() {
			value, err := jsonValue(dec)
			if err != nil {
				return nil, err
			}
			items = append(items, value)
		}
		_, err := dec.Token()
		return items, err
	default:
		return token, nil
	}
}

// LoadImport reads the staged snapshot. The key is used only to verify that the
// opaque Vault files still decrypt to the declared revisions.
func LoadImport(dir string) (*ImportSnapshot, error) {
	files, err := os.ReadDir(filepath.Join(dir, "data"))
	if err != nil || len(files) != len(sourceFiles) {
		return nil, errors.New("unexpected set of staged JSON sources")
	}
	for _, file := range files {
		if !slices.Contains(sourceFiles, file.Name()) {
			return nil, errors.New("unexpected staged JSON source")
		}
	}
	data := make(map[string]json.RawMessage)
	static := importStatic{}
	for _, name := range sourceFiles {
		raw, err := readImportFile(dir, "data/"+name)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		canonical, err := canonicalJSON(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid JSON in %s", name)
		}
		data[name] = canonical
		static.Sources = append(static.Sources, inputSource{"data/" + name, canonical})
	}
	if err := loadInline(dir, &static); err != nil {
		return nil, err
	}
	if err := loadDocuments(data, &static); err != nil {
		return nil, err
	}
	if err := loadSections(data, &static); err != nil {
		return nil, err
	}
	slices.SortFunc(static.Sources, func(a, b inputSource) int { return strings.Compare(a.Path, b.Path) })
	slices.SortFunc(static.Content, func(a, b Content) int {
		return cmp.Or(cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.SortOrder, b.SortOrder), cmp.Compare(a.ID, b.ID))
	})
	snapshot := ImportSnapshot{static: static, state: map[string]bool{}}
	if err := loadRuntime(dir, &snapshot); err != nil {
		return nil, err
	}
	return &snapshot, nil
}

func loadInline(dir string, target *importStatic) error {
	root := filepath.Join(dir, "inline")
	count := 0
	err := filepath.WalkDir(root, func(filename string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return errors.New("unable to enumerate inline sources")
		}
		if entry.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(dir, filename)
		if err != nil {
			return errors.New("invalid inline path")
		}
		path := filepath.ToSlash(rel)
		switch filepath.Ext(path) {
		case ".astro", ".ts", ".kt":
		default:
			return errors.New("unexpected inline source type")
		}
		raw, err := readImportFile(dir, path)
		if err != nil {
			return err
		}
		target.Sources = append(target.Sources, inputSource{path, raw})
		count++
		return nil
	})
	if err != nil {
		return err
	}
	if count == 0 {
		return errors.New("no staged inline sources")
	}
	return nil
}

func loadRuntime(dir string, snapshot *ImportSnapshot) error {
	var state map[string]*bool
	for _, entry := range []struct {
		filename string
		target   any
	}{{"state.json", &state}, {"auth.json", &snapshot.auth}} {
		raw, err := readImportFile(dir, "server/"+entry.filename)
		if err != nil {
			return fmt.Errorf("read runtime %s: %w", entry.filename, err)
		}
		canonical, err := canonicalJSON(raw)
		decoder := json.NewDecoder(bytes.NewReader(canonical))
		decoder.DisallowUnknownFields()
		if err != nil || len(canonical) == 0 || canonical[0] != '{' || decoder.Decode(entry.target) != nil {
			return fmt.Errorf("invalid runtime %s", entry.filename)
		}
	}
	if state == nil || len(state) > statekey.MaxCount {
		return errors.New("invalid state map")
	}
	for key, value := range state {
		if !statekey.Valid(key) || value == nil {
			return errors.New("invalid state entry")
		}
		snapshot.state[key] = *value
	}
	auth := &snapshot.auth
	if auth.Sessions == nil {
		auth.Sessions = map[string]time.Time{}
	}
	if auth.Sends == nil {
		auth.Sends = []time.Time{}
	}
	for hash, expiry := range auth.Sessions {
		if _, err := decodeHash(hash); err != nil || expiry.Unix() <= 0 {
			return errors.New("invalid legacy session")
		}
		auth.Sessions[hash] = expiry.UTC()
	}
	challenge := auth.Challenge
	if challenge.ID != "" {
		if _, err := decodeHash(challenge.Hash); err != nil || challenge.Expires.Unix() <= 0 ||
			challenge.Attempts < 0 || challenge.Attempts > 5 {
			return errors.New("invalid legacy challenge")
		}
		auth.Challenge.Expires = challenge.Expires.UTC()
	} else if challenge != (LoginChallenge{}) {
		return errors.New("incomplete legacy challenge")
	}
	for i, sent := range auth.Sends {
		if sent.Unix() <= 0 {
			return errors.New("invalid send timestamp")
		}
		auth.Sends[i] = sent.UTC()
	}
	return loadLegacyVault(dir, snapshot)
}

func decodeHash(hash string) ([]byte, error) {
	raw, err := hex.DecodeString(hash)
	if err != nil || len(raw) != sha256.Size || hash != hex.EncodeToString(raw) {
		return nil, errors.New("invalid legacy HMAC encoding")
	}
	return raw, nil
}

func loadLegacyVault(dir string, snapshot *ImportSnapshot) error {
	if _, err := os.Lstat(filepath.Join(dir, "server/vault.enc")); errors.Is(err, os.ErrNotExist) {
		if _, err := os.Lstat(filepath.Join(dir, "server/vault.enc.prev")); errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return errors.New("previous card revision has no current envelope")
	}
	keyText, err := readImportFile(dir, "server/vault.key")
	if err != nil {
		return errors.New("vault verification key unavailable")
	}
	key, err := hex.DecodeString(strings.TrimSpace(string(keyText)))
	if err != nil || len(key) != 32 {
		return errors.New("invalid vault verification key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	for _, name := range []string{"vault.enc.prev", "vault.enc"} {
		path := "server/" + name
		if _, err := os.Lstat(filepath.Join(dir, path)); name == "vault.enc.prev" && errors.Is(err, os.ErrNotExist) {
			continue
		}
		raw, err := readImportFile(dir, path)
		if err != nil {
			return err
		}
		doc, err := vaultenvelope.Open(aead, raw)
		deleted := doc.Blob == "" && name == "vault.enc" && len(snapshot.vault) == 0
		if err != nil || doc.Rev <= 0 || (doc.Blob == "" && !deleted) || len(doc.Blob) > vaultenvelope.MaxBlob ||
			(name == "vault.enc" && len(snapshot.vault) == 1 && doc.Rev-1 != snapshot.vault[0].Revision) {
			return errors.New("invalid Vault envelope, ciphertext or revision sequence")
		}
		entry := importVault{Revision: doc.Rev, Envelope: raw, Deleted: deleted}
		if name == "vault.enc" && !deleted {
			entry.Fingerprint = VaultFingerprint(doc.Blob)
			if entry.Fingerprint == "" {
				return errors.New("missing imported card fingerprint")
			}
			if doc.Appearance != nil {
				entry.Name, entry.Icon = doc.Appearance.Name, doc.Appearance.Icon
			}
			if expanded, ok := snapshot.state["secrets"]; ok {
				id := snapshot.importedCardID()
				if _, exists := snapshot.state[id]; exists {
					return errors.New("conflicting imported card fold state")
				}
				snapshot.state[id] = expanded
				delete(snapshot.state, "secrets")
			}
		}
		snapshot.vault = append(snapshot.vault, entry)
	}
	return nil
}
