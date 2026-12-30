package storage

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
)

func loadSections(data map[string]json.RawMessage, target *importStatic) error {
	for _, section := range []struct {
		kind ContentKind
		file string
	}{{Medicine, "medicine.json"}, {Billing, "billing.json"}, {Naming, "naming.json"}, {Politics, "politics.json"}} {
		if err := target.addContent(section.kind, string(section.kind), 0, data[section.file]); err != nil {
			return err
		}
	}
	var catalog []json.RawMessage
	if err := json.Unmarshal(data["catalog.json"], &catalog); err != nil || catalog == nil {
		return errors.New("invalid catalog list")
	}
	for i, entry := range catalog {
		if !validCatalogGroup(entry) {
			return fmt.Errorf("invalid entries or fields in catalog group %d", i+1)
		}
		if err := target.addContent(Catalog, fmt.Sprintf("catalog-%d", i+1), i, entry); err != nil {
			return err
		}
	}
	var trips []json.RawMessage
	if err := json.Unmarshal(data["travel.json"], &trips); err != nil || trips == nil {
		return errors.New("invalid trip list")
	}
	tripIDs := map[string]bool{}
	eventOrder := 0
	for i, raw := range trips {
		var trip map[string]json.RawMessage
		var id string
		var items []json.RawMessage
		if json.Unmarshal(raw, &trip) != nil || json.Unmarshal(trip["id"], &id) != nil ||
			id == "" || tripIDs[id] || json.Unmarshal(trip["items"], &items) != nil || items == nil {
			return errors.New("invalid or duplicate trip")
		}
		tripIDs[id] = true
		if err := target.addContent(Trip, id, i, raw); err != nil {
			return err
		}
		occurrences := map[string]int{}
		for _, item := range items {
			var event map[string]json.RawMessage
			var kind string
			if json.Unmarshal(item, &event) != nil || json.Unmarshal(event["kind"], &kind) != nil || kind == "" {
				return errors.New("invalid trip item")
			}
			key := stableID("event", id, string(item))
			occurrences[key]++
			body, err := json.Marshal(map[string]any{"tripId": id, "item": item})
			if err != nil {
				return err
			}
			eventID := fmt.Sprintf("%s-%d", key, occurrences[key])
			if err := target.addContent(Event, eventID, eventOrder, body); err != nil {
				return err
			}
			eventOrder++
		}
	}
	return nil
}

// Import preserves the original JSON for rollback. Validate the exact field names
// consumed by the web and SQLite, including the nested values rendered as cards.
func validCatalogGroup(raw json.RawMessage) bool {
	var group map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if decoder.Decode(&group) != nil || !optionalStrings(group, "title") {
		return false
	}
	entries, ok := group["entries"].([]any)
	if !ok {
		return false
	}
	ids := make(map[string]bool, len(entries))
	for _, value := range entries {
		entry, ok := value.(map[string]any)
		if !ok {
			return false
		}
		id, hasID := entry["id"].(string)
		title, hasTitle := entry["title"].(string)
		if !hasID || !hasTitle || strings.Trim(id, " \t\n\r") == "" || strings.Trim(title, " \t\n\r") == "" ||
			ids[id] || !optionalStrings(entry, "summary", "note") {
			return false
		}
		ids[id] = true
		if rawSpecs, exists := entry["specs"]; exists {
			specs, ok := rawSpecs.([]any)
			if !ok {
				return false
			}
			for _, spec := range specs {
				if !stringPair(spec, "label", "value") {
					return false
				}
			}
		}
		if source := entry["source"]; source != nil && !stringPair(source, "label", "url") {
			return false
		}
	}
	return true
}

func optionalStrings(object map[string]any, keys ...string) bool {
	for _, key := range keys {
		if value, exists := object[key]; exists {
			if _, ok := value.(string); !ok {
				return false
			}
		}
	}
	return true
}

func stringPair(value any, first, second string) bool {
	object, ok := value.(map[string]any)
	if !ok {
		return false
	}
	_, hasFirst := object[first].(string)
	_, hasSecond := object[second].(string)
	return hasFirst && hasSecond
}

func stableID(kind string, parts ...string) string {
	return kind + "-" + digestJSON(parts)
}

func (target *importStatic) addContent(kind ContentKind, id string, order int, body json.RawMessage) error {
	if len(id) == 0 || len(id) > 200 || len(body) == 0 || body[0] != '{' {
		return fmt.Errorf("invalid %s record", kind)
	}
	target.Content = append(target.Content, Content{Kind: kind, ID: id, SortOrder: order, Body: body})
	return nil
}

type legacyDocument struct {
	Path string   `json:"path"`
	Sigs []string `json:"sigs"`
	Same []string `json:"same"`
}

type documentPart struct {
	Key          string          `json:"legacyKey"`
	CanonicalKey string          `json:"canonicalKey"`
	Link         json.RawMessage `json:"link"`
}

func loadDocuments(data map[string]json.RawMessage, target *importStatic) error {
	var manifest struct {
		Files []json.RawMessage `json:"files"`
	}
	var metadata, links map[string]json.RawMessage
	if json.Unmarshal(data["docs.json"], &manifest) != nil || manifest.Files == nil ||
		json.Unmarshal(data["docs-meta.json"], &metadata) != nil || metadata == nil ||
		json.Unmarshal(data["docs-links.json"], &links) != nil || links == nil {
		return errors.New("invalid document sources")
	}
	rows := make([]legacyDocument, len(manifest.Files))
	docs := map[string]bool{}
	signatures := map[string]bool{}
	known := map[string]bool{}
	for i, raw := range manifest.Files {
		row := &rows[i]
		if json.Unmarshal(raw, row) != nil || row.Path == "" || docs[row.Path] {
			return errors.New("invalid or duplicate manifest path")
		}
		docs[row.Path], known[row.Path] = true, true
		for _, sig := range row.Sigs {
			if sig == "" {
				return errors.New("invalid signature path")
			}
			signatures[sig], known[sig] = true, true
		}
		for _, same := range row.Same {
			if same == "" {
				return errors.New("invalid same-file path")
			}
			known[same] = true
		}
	}
	for key := range metadata {
		if !docs[key] {
			return errors.New("document metadata has no manifest row")
		}
	}
	duplicates := map[string]string{}
	for key, value := range links {
		var fields struct {
			DuplicateOf string `json:"duplicateOf"`
		}
		var directURL string
		if key == "" || len(value) == 0 || (value[0] != '"' && value[0] != '{') ||
			(json.Unmarshal(value, &directURL) != nil && json.Unmarshal(value, &fields) != nil) {
			return errors.New("invalid document link record")
		}
		known[key] = true
		if fields.DuplicateOf != "" {
			duplicates[key] = fields.DuplicateOf
		}
	}
	canonical := map[string]string{}
	for _, key := range slices.Sorted(maps.Keys(known)) {
		current := key
		seen := map[string]bool{}
		for duplicates[current] != "" {
			if seen[current] {
				return errors.New("cyclic document duplicate reference")
			}
			seen[current] = true
			current = duplicates[current]
			if !known[current] {
				return errors.New("orphan document duplicate reference")
			}
		}
		if (docs[key] && !docs[current]) || (signatures[key] && !signatures[current]) {
			return errors.New("document duplicate references a different record type")
		}
		canonical[key] = current
	}
	aliases := map[string]string{}
	for i, row := range rows {
		resolved := canonical[row.Path]
		id := stableID("document", row.Path)
		aliases[row.Path] = stableID("document", resolved)
		sigs := make([]documentPart, 0, len(row.Sigs))
		for _, sig := range row.Sigs {
			part := documentPart{sig, canonical[sig], links[sig]}
			sigs = append(sigs, part)
		}
		body, err := json.Marshal(map[string]any{
			"manifest": manifest.Files[i], "metadata": metadata[row.Path],
			"link": links[row.Path], "canonicalKey": resolved, "signatures": sigs,
		})
		if err != nil {
			return err
		}
		if err := target.addContent(Document, id, i, body); err != nil {
			return err
		}
	}
	for _, row := range rows {
		for _, same := range row.Same {
			if docs[same] {
				continue
			}
			id := aliases[row.Path]
			if previous, exists := aliases[same]; exists && previous != id {
				return errors.New("ambiguous document alias")
			}
			aliases[same] = id
		}
	}
	for _, key := range slices.Sorted(maps.Keys(aliases)) {
		target.Aliases = append(target.Aliases, documentAlias{key, aliases[key]})
	}
	return nil
}
