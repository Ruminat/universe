package main

import (
	"errors"
	"net/url"
	"slices"
	"strings"
	"universe-api/internal/reader"
	"universe-api/internal/storage"
)

func (s readSession) relations(t *readTree, n *readNode) ([]reader.Relation, error) {
	result := []reader.Relation{}
	root := t.root
	local := func(kind, field, value, relation string) {
		if value == "" {
			return
		}
		branch := root.branch(kind)
		if branch == nil {
			return
		}
		for i, row := range branch.rows {
			object, ok := row.(map[string]any)
			if ok && readString(object, field) == value {
				target := s.child(root, branch, i, false)
				result = append(result, reader.Relation{Type: relation, Label: target.card.Title, Ref: target.card.Ref, URL: readString(target.fields, "url")})
				return
			}
		}
	}
	switch n.card.Type {
	case "timeline":
		local("topics", "id", readString(n.fields, "topic"), "topic")
		local("newDriveDocuments", "name", readString(n.fields, "document"), "attachment")
	case "phrases":
		local("categories", "id", readString(n.fields, "categoryId"), "category")
	case "variants":
		local("languages", "id", readString(n.fields, "languageId"), "language")
	case "labs":
		local("labCategories", "id", readString(n.fields, "cat"), "category")
	}
	if n.card.Type == "document" {
		key := readString(n.fields, "canonicalKey", "link.duplicateOf")
		if key != "" && key != readString(n.fields, "manifest.path") {
			id, err := s.api.db.DocumentID(s.ctx, s.owner, key)
			if err != nil && !errors.Is(err, storage.ErrMissing) {
				return nil, err
			}
			if err == nil && id != n.loc.ID {
				if _, err := s.api.db.ContentItem(s.ctx, s.owner, storage.Document, id); err == nil {
					result = append(result, reader.Relation{Type: "canonicalDocument", Label: preview(key, 72), Ref: s.ref(readRef{Kind: storage.Document, ID: id})})
				} else if !errors.Is(err, storage.ErrMissing) {
					return nil, err
				}
			}
		}
	}
	for _, key := range linkFields {
		raw := readString(n.fields, key)
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			continue
		}
		relation := reader.Relation{Type: "source", Label: n.card.Title, URL: raw}
		switch key {
		case "link", "link.url":
			relation.Type = "documentLink"
			if n.card.Type == "signatures" {
				relation.Type = "signature"
			}
		case "drive", "driveFolder":
			relation.Type = "folder"
		case "item.map", "item.fromMap", "item.toMap":
			relation.Type = "map"
		}
		if label := readString(n.fields, "source.label"); key == "source.url" && label != "" {
			relation.Label = preview(label, 72)
		}
		if key == "url" && (n.card.Type == "item.documents" || n.card.Type == "newDriveDocuments") {
			relation.Type = "attachment"
			id, err := s.api.db.DocumentByURL(s.ctx, s.owner, raw)
			if err != nil && !errors.Is(err, storage.ErrMissing) {
				return nil, err
			}
			if err == nil {
				relation.Ref = s.ref(readRef{Kind: storage.Document, ID: id})
			}
		}
		result = append(result, relation)
	}
	return result, nil
}

var linkFields = []string{"link.url", "link", "url", "drive", "driveFolder", "source", "source.url", "item.fromMap", "item.toMap", "item.map"}

func isLinkField(key string) bool { return slices.Contains(linkFields, key) }

// Imports can predate URL validation. Only ordinary navigation links belong in
// a reader projection. A textual source attribution is also valid.
func readableLinkValue(key, raw string) bool {
	if raw == "" {
		return true
	}
	u, err := url.Parse(raw)
	if key == "source" && !strings.Contains(raw, "://") && !strings.Contains(raw, "@") {
		return true
	}
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return false
	}
	for _, params := range []string{u.RawQuery, u.Fragment} {
		values, err := url.ParseQuery(params)
		if err != nil {
			return false
		}
		for k := range values {
			name := strings.ToLower(k)
			if name == "key" || name == "sig" || name == "authorization" || name == "password" || strings.Contains(name, "signature") || strings.Contains(name, "token") || strings.Contains(name, "credential") || strings.Contains(name, "secret") || strings.Contains(name, "accesskey") || strings.Contains(name, "access_key") || strings.HasSuffix(name, "api_key") || strings.HasSuffix(name, "api-key") || name == "apikey" {
				return false
			}
		}
	}
	return true
}
