package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

type contentEdit func(json.RawMessage) (json.RawMessage, error)

func contentObject(body json.RawMessage) (map[string]json.RawMessage, error) {
	fields := make(map[string]json.RawMessage)
	if len(body) != 0 && !bytes.Equal(body, []byte("null")) {
		err := json.Unmarshal(body, &fields)
		return fields, err
	}
	return fields, nil
}

func mergeFields(current json.RawMessage, patch any, nested ...string) (json.RawMessage, error) {
	fields, err := contentObject(current)
	if err != nil {
		return nil, err
	}
	return mergeObjectFields(fields, patch, nested)
}

func mergeObjectFields(fields map[string]json.RawMessage, patch any, nested []string) (json.RawMessage, error) {
	body, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	changes, err := contentObject(body)
	if err != nil {
		return nil, err
	}
	for _, key := range nested {
		encoded, found := changes[key]
		if !found {
			continue
		}
		if changes[key], err = mergeFields(fields[key], encoded); err != nil {
			return nil, err
		}
	}
	for key, v := range changes {
		fields[key] = v
	}
	return json.Marshal(fields)
}

// A typed replacement clears omitted known fields and retains fields written by newer clients.
func replaceFields(current json.RawMessage, replacement any, optionalFields ...string) (json.RawMessage, error) {
	fields, err := contentObject(current)
	if err != nil {
		return nil, err
	}
	for _, key := range optionalFields {
		delete(fields, key)
	}
	return mergeObjectFields(fields, replacement, nil)
}

func validID(s string) bool {
	return s != "" && len(s) <= 200 && s != "." && s != ".." && !strings.ContainsAny(s, "/\\%?#") &&
		strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.IsSpace(r) }) < 0
}

func validRelativePath(s string) bool {
	if !validText(s) || len(s) > 1024 || strings.ContainsAny(s, "\\:\x00\r\n") {
		return false
	}
	for part := range strings.SplitSeq(s, "/") {
		if part == "." || part == ".." || strings.TrimSpace(part) == "" {
			return false
		}
	}
	return true
}

func validText(s string) bool {
	return contentfields.ValidText(s)
}

func validDate(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil
}

func validClock(s string) bool {
	if s == "" {
		return true
	}
	_, err := time.Parse("15:04", s)
	return err == nil
}

func validURL(raw string, driveOnly bool) bool {
	if raw == "" {
		return true
	}
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 2048 || strings.Contains(raw, "\\") || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return false
	}
	return !driveOnly || (u.Port() == "" && (u.Hostname() == "drive.google.com" || u.Hostname() == "docs.google.com"))
}

func typedContentEdit(kind storage.ContentKind, id string, raw json.RawMessage) (contentEdit, error) {
	switch kind {
	case storage.Phrasebook:
		var p contentfields.PhrasebookFields
		if id != "phrasebook" || decodeObject(raw, &p) != nil {
			return nil, storage.ErrInvalid
		}
		return func(current json.RawMessage) (json.RawMessage, error) { return storage.EditPhrasebook(current, p) }, nil
	case storage.Document:
		var p documentEdit
		if err := decodeObject(raw, &p); err != nil || p.Manifest == nil && p.Metadata == nil && p.Link == nil && p.Signatures == nil {
			return nil, storage.ErrInvalid
		}
		return editDocument(p), nil
	case storage.Trip:
		var p tripEdit
		if err := decodeObject(raw, &p); err != nil {
			return nil, err
		}
		return editTrip(id, p), nil
	case storage.Event:
		var p tripItemEdit
		if err := decodeObject(raw, &p); err != nil {
			return nil, err
		}
		return p.apply, nil
	case storage.Billing:
		var p billingEdit
		return sectionEdit(raw, &p, func() bool {
			return validFields(p.Fields) && (p.Source == nil || validURL(*p.Source, false))
		}, id == "billing", `{"fields":[]}`)
	case storage.Catalog:
		var p catalogEdit
		return sectionEdit(raw, &p, p.valid, true, "{}")
	case storage.Naming:
		var p namingEdit
		return sectionEdit(raw, &p, p.valid, id == "naming", `{"rules":[],"examples":[]}`)
	case storage.Politics:
		var p politicsEdit
		return sectionEdit(raw, &p, p.valid, id == "politics", `{"sections":[]}`)
	default:
		return nil, storage.ErrInvalid
	}
}

func contentPatch(w http.ResponseWriter, r *http.Request) (patch struct {
	Revision  *int64          `json:"revision"`
	SortOrder *int            `json:"sortOrder"`
	Fields    json.RawMessage `json:"fields"`
}, err error,
) {
	err = decodeBody(w, r, maxBody, &patch, true)
	if err == nil && (!validRevision(patch.Revision) || (patch.SortOrder != nil && (*patch.SortOrder < 0 || *patch.SortOrder > 1_000_000))) {
		err = storage.ErrInvalid
	}
	return patch, err
}
