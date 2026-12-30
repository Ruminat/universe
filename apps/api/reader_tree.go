package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"unicode/utf8"
	"universe-api/internal/reader"
	"universe-api/internal/storage"
)

type readRef struct {
	Kind storage.ContentKind `json:"k"`
	ID   string              `json:"i"`
	Node string              `json:"n,omitempty"`
}

type readSession struct {
	ctx   context.Context
	api   *universeAPI
	owner string
}

type readNode struct {
	card        reader.Card
	parent      *reader.Card
	fields      map[string]any
	long        map[string]string
	collections []reader.Collection
	branches    []*readBranch
	loc         readRef
}

// A branch holds the decoded source array. Compute child identities on demand
// without building cards or recursively projecting their descendants.
type readBranch struct {
	model      readModel
	id         string
	rows       []any
	singleton  bool
	medicalIDs []medicalEntry
	keys       []string
	counts     map[string]int
}

type readTree struct {
	record storage.Content
	root   *readNode
}

// Callers pass decoded JSON, strings or the private token structs.
func readerJSON(v any) []byte {
	data, err := json.Marshal(v)
	if err != nil {
		panic("invalid internal reader value")
	}
	return data
}

func componentID(parts ...string) string {
	hash := sha256.Sum256(readerJSON(parts))
	return base64.RawURLEncoding.EncodeToString(hash[:16])
}

func preview(s string, limit int) string {
	for i := range s {
		if limit == 0 {
			return s[:i] + "…"
		}
		limit--
	}
	return s
}

func readString(fields map[string]any, keys ...string) string {
	for _, key := range keys {
		if s, ok := fields[key].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func selectValue(value any, selector string) (any, bool) {
	if selector == "value" {
		switch value.(type) {
		case string, json.Number, bool:
			return value, true
		}
	}
	for _, p := range strings.Split(selector, ".") {
		object, ok := value.(map[string]any)
		if !ok {
			return nil, false
		}
		value, ok = object[p]
		if !ok {
			return nil, false
		}
	}
	return value, true
}

func (s readSession) ref(loc readRef) string { return s.seal("ref", loc) }

func readTitle(m readModel, fields map[string]any) string {
	title := readString(fields, "metadata.title", "title", "item.title", "item.name", "name", "meaning", "label", "topic", "folder", "what", "good", "manifest.path", "legacyKey", "source.label", "item.number", "text", "value", "date", "id")
	if title == "" || title == m.key {
		title = m.title
	}
	return preview(title, 72)
}

func (s readSession) tree(item storage.Content, summariesOnly bool) (*readTree, error) {
	section, m, ok := readerModel(item.Kind)
	if !ok {
		return nil, storage.ErrMissing
	}
	var value any
	dec := json.NewDecoder(bytes.NewReader(item.Body))
	dec.UseNumber()
	if err := dec.Decode(&value); err != nil {
		return nil, err
	}
	var parent *reader.Card
	if item.Kind == storage.Event {
		tripID, _ := selectValue(value, "tripId")
		if id, ok := tripID.(string); ok {
			trip, err := s.api.db.ContentItem(s.ctx, s.owner, storage.Trip, id)
			if err != nil && !errors.Is(err, storage.ErrMissing) {
				return nil, err
			}
			if err == nil {
				var header struct{ Title string }
				if err := json.Unmarshal(trip.Body, &header); err != nil {
					return nil, err
				}
				title := preview(header.Title, 72)
				parent = &reader.Card{Ref: s.ref(readRef{Kind: storage.Trip, ID: id}), Type: "trip", Title: title, Path: []string{section.title, title}}
			}
		}
	}
	var medicalIDs []medicalEntry
	if !summariesOnly && item.Kind == storage.Medicine {
		_, ids, err := readMedicalEntries(item.Body)
		if err != nil {
			return nil, err
		}
		medicalIDs = ids
	}
	root := s.project(readRef{Kind: item.Kind, ID: item.ID}, parent, section.title, m, value, summariesOnly, medicalIDs)
	return &readTree{record: item, root: root}, nil
}

func (s readSession) project(loc readRef, parent *reader.Card, section string, m readModel, value any, summary bool, medicalIDs []medicalEntry) *readNode {
	n := &readNode{loc: loc, parent: parent, fields: map[string]any{}, collections: []reader.Collection{}}
	for _, key := range m.selectors() {
		v, ok := selectValue(value, key)
		if !ok {
			continue
		}
		if text, ok := v.(string); ok && isLinkField(key) && !readableLinkValue(key, text) {
			continue
		}
		switch v.(type) {
		case nil, string, json.Number, bool:
			n.fields[key] = v
		}
	}
	title := readTitle(m, n.fields)
	if loc.Node == "" {
		n.fields["id"] = loc.ID
	}
	path := []string{section, title}
	if parent != nil {
		path = slices.Clone(parent.Path)
		if title != m.title {
			path = append(path, m.title)
		}
		path = append(path, title)
	}
	n.card = reader.Card{Ref: s.ref(loc), Type: m.key, Title: title, Path: path}
	if summary {
		return n
	}
	for _, key := range slices.Sorted(maps.Keys(n.fields)) {
		txt, ok := n.fields[key].(string)
		if !ok || len(txt) <= 2048 {
			continue
		}
		if n.long == nil {
			n.long = map[string]string{}
		}
		n.long[key] = txt
		delete(n.fields, key)
		branch := &readBranch{id: "text." + key, model: texts("textPart", "Часть текста")}
		for len(txt) > 0 {
			end := min(len(txt), 2048)
			for end < len(txt) && !utf8.RuneStart(txt[end]) {
				end--
			}
			branch.rows = append(branch.rows, txt[:end])
			txt = txt[end:]
		}
		n.addBranch(branch, "Текст · "+key)
	}
	for _, child := range m.children {
		source, ok := selectValue(value, child.key)
		if !ok || source == nil {
			continue
		}
		rows, isArray := source.([]any)
		if !isArray {
			rows = []any{source}
		}
		branch := &readBranch{id: child.key, model: child, rows: rows, singleton: !isArray}
		if child.key == "timeline" {
			branch.medicalIDs = medicalIDs
		}
		if m.key == "labs" && child.key == "values" {
			dates, ok := source.(map[string]any)
			if !ok {
				continue
			}
			branch.rows = nil
			branch.singleton = false
			for _, date := range slices.Sorted(maps.Keys(dates)) {
				row, ok := dates[date].(map[string]any)
				if ok {
					row = maps.Clone(row)
				} else {
					row = map[string]any{"value": dates[date]}
				}
				row["date"] = date
				branch.rows = append(branch.rows, row)
			}
		}
		n.addBranch(branch, child.title)
	}
	if loc.Kind == storage.Trip && loc.Node == "" {
		n.collections = append(n.collections, reader.Collection{ID: "items", Title: "Пункты поездки"})
	}
	return n
}

func (n *readNode) addBranch(b *readBranch, title string) {
	n.branches = append(n.branches, b)
	n.collections = append(n.collections, reader.Collection{ID: b.id, Title: title})
}

func (n *readNode) branch(id string) *readBranch {
	for _, b := range n.branches {
		if b.id == id {
			return b
		}
	}
	return nil
}

func matchingSnippet(n *readNode, query string) string {
	match := func(value string) string {
		// Count runes in the folded string so Unicode case mappings with a
		// different UTF-8 byte width still point into the original string.
		lower := strings.ToLower(value)
		pos := strings.Index(lower, query)
		if pos < 0 {
			return ""
		}
		index := utf8.RuneCountInString(lower[:pos])
		runes := []rune(value)
		return string(runes[max(0, index-48):min(len(runes), index+utf8.RuneCountInString(query)+48)])
	}
	if snippet := match(n.card.Title); snippet != "" {
		return snippet
	}
	for _, k := range slices.Sorted(maps.Keys(n.fields)) {
		if n.fields[k] != nil {
			if snippet := match(fmt.Sprint(n.fields[k])); snippet != "" {
				return snippet
			}
		}
	}
	for _, k := range slices.Sorted(maps.Keys(n.long)) {
		if snippet := match(n.long[k]); snippet != "" {
			return snippet
		}
	}
	return ""
}
