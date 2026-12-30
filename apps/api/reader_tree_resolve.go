package main

import (
	"maps"
	"strconv"
	"strings"
	"universe-api/internal/storage"
)

func (b *readBranch) identity(index int) string {
	if b.counts == nil {
		b.counts = map[string]int{}
	}
	for i := len(b.keys); i <= index; i++ {
		row := b.rows[i]
		obj, isObject := row.(map[string]any)
		key := ""
		switch {
		case i < len(b.medicalIDs):
			key = "id:" + b.medicalIDs[i].ID
		case isObject && readString(obj, "id") != "":
			key = "id:" + readString(obj, "id")
		case b.singleton:
			key = "object"
		default:
			if natural := legacyNaturalKey(b.id, obj); natural != "" {
				key = "key:" + natural
			} else {
				key = "legacy:" + componentID(string(readerJSON(row)))
			}
		}
		b.counts[key]++
		b.keys = append(b.keys, componentID(key, strconv.Itoa(b.counts[key])))
	}
	return b.keys[index]
}

func legacyNaturalKey(collection string, row map[string]any) string {
	switch collection {
	case "labDates":
		return readString(row, "key")
	case "values", "days":
		return readString(row, "date")
	case "diagnoses":
		return readString(row, "code")
	case "signatures":
		return readString(row, "legacyKey")
	case "fields", "specs", "current.phones", "item.documents":
		return readString(row, "label")
	case "rules":
		return readString(row, "title")
	case "newDriveDocuments":
		return readString(row, "name")
	case "examples":
		return readString(row, "bad")
	case "items", "stool":
		return readString(row, "topic", "name")
	case "studies", "otherTests", "teeth":
		date := readString(row, "date")
		if date != "" {
			return componentID(date, readString(row, "kind", "name", "what"))
		}
	}
	return ""
}

func (s readSession) child(parent *readNode, b *readBranch, index int, summary bool) *readNode {
	loc := parent.loc
	segment := b.id + "/" + b.identity(index)
	if loc.Node == "" {
		loc.Node = segment
	} else {
		loc.Node += "/" + segment
	}
	row := b.rows[index]
	if index < len(b.medicalIDs) {
		if object, ok := row.(map[string]any); ok && readString(object, "id") == "" {
			object = maps.Clone(object)
			object["id"] = b.medicalIDs[index].ID
			row = object
		}
	}
	if parent.card.Type == "days" && b.id == "entries" {
		if pair, ok := row.([]any); ok && len(pair) == 2 {
			row = map[string]any{"time": pair[0], "value": pair[1]}
		}
	}
	return s.project(loc, &parent.card, "", b.model, row, summary, nil)
}

func (s readSession) findNode(t *readTree, path string) (*readNode, error) {
	n := t.root
	for path != "" {
		collection, rest, ok := strings.Cut(path, "/")
		if !ok {
			return nil, storage.ErrInvalid
		}
		key, remaining, _ := strings.Cut(rest, "/")
		path = remaining
		branch := n.branch(collection)
		if branch == nil {
			return nil, storage.ErrMissing
		}
		found := false
		for i := range branch.rows {
			if err := s.ctx.Err(); err != nil {
				return nil, err
			}
			if branch.identity(i) == key {
				n = s.child(n, branch, i, false)
				found = true
				break
			}
		}
		if !found {
			return nil, storage.ErrMissing
		}
	}
	return n, nil
}

func (s readSession) resolve(ref string) (*readTree, *readNode, error) {
	var loc readRef
	if err := s.unseal("ref", ref, &loc); err != nil {
		return nil, nil, err
	}
	if _, _, ok := readerModel(loc.Kind); !ok {
		return nil, nil, storage.ErrInvalid
	}
	record, err := s.api.db.ContentItem(s.ctx, s.owner, loc.Kind, loc.ID)
	if err != nil {
		return nil, nil, err
	}
	tree, err := s.tree(record, false)
	if err != nil {
		return nil, nil, err
	}
	n, err := s.findNode(tree, loc.Node)
	return tree, n, err
}
