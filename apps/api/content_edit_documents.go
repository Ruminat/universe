package main

import (
	"encoding/json"
	"strings"
	"time"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

type documentEdit = contentfields.DocumentEdit[json.RawMessage]

func editDocument(p documentEdit) contentEdit {
	return func(current json.RawMessage) (json.RawMessage, error) {
		if p.Manifest != nil {
			if len(current) != 0 || !validRelativePath(p.Manifest.Path) || p.Manifest.Size == nil ||
				*p.Manifest.Size < 0 || !validDate(p.Manifest.Modified) {
				return nil, storage.ErrInvalid
			}
		} else if len(current) == 0 {
			return nil, storage.ErrInvalid
		}
		fields, err := contentObject(current)
		if err != nil {
			return nil, err
		}
		if p.Link != nil {
			var link struct {
				DuplicateOf string `json:"duplicateOf"`
				Deleted     bool   `json:"deleted"`
			}
			if len(fields["link"]) != 0 && fields["link"][0] == '{' {
				if err := json.Unmarshal(fields["link"], &link); err != nil {
					return nil, err
				}
			}
			if link.DuplicateOf != "" || link.Deleted || !validRelativePath(p.Link.Path) || !validURL(p.Link.URL, true) || p.Link.URL == "" {
				return nil, storage.ErrInvalid
			}
		}
		if p.Signatures != nil {
			if p.Link == nil || len(*p.Signatures) > 8 {
				return nil, storage.ErrInvalid
			}
			keys, destinations := map[string]bool{}, map[string]bool{}
			for _, sig := range *p.Signatures {
				suffix, matches := strings.CutPrefix(sig.Link.Path, p.Link.Path)
				if !validRelativePath(sig.LegacyKey) || sig.CanonicalKey != sig.Link.Path ||
					!matches || !strings.HasPrefix(suffix, ".") || !strings.HasSuffix(suffix, ".sig") ||
					strings.Contains(suffix, "/") || !validRelativePath(sig.Link.Path) ||
					sig.Link.URL == "" || !validURL(sig.Link.URL, true) ||
					keys[sig.LegacyKey] || destinations[sig.Link.Path] {
					return nil, storage.ErrInvalid
				}
				keys[sig.LegacyKey], destinations[sig.Link.Path] = true, true
			}
		}
		if p.Metadata != nil && p.Metadata.Date != nil {
			var date *string
			if err := json.Unmarshal(p.Metadata.Date, &date); err != nil {
				return nil, storage.ErrInvalid
			}
			if date != nil {
				_, monthErr := time.Parse("2006-01", *date)
				if monthErr != nil && !validDate(*date) {
					return nil, storage.ErrInvalid
				}
			}
		}
		if len(current) == 0 {
			path, err := json.Marshal(p.Manifest.Path)
			if err != nil {
				return nil, err
			}
			current, err = json.Marshal(map[string]json.RawMessage{
				"canonicalKey": path, "signatures": json.RawMessage("[]"),
				"metadata": json.RawMessage("null"), "link": json.RawMessage("null"),
			})
			if err != nil {
				return nil, err
			}
		}
		merged, err := mergeFields(current, p, "metadata")
		if err != nil || p.Signatures == nil {
			return merged, err
		}
		// Existing clients read the manifest's signature keys to render the links.
		keys := make([]string, 0, len(*p.Signatures))
		for _, sig := range *p.Signatures {
			keys = append(keys, sig.LegacyKey)
		}
		return mergeFields(merged, map[string]any{"manifest": map[string]any{"sigs": keys}}, "manifest")
	}
}
