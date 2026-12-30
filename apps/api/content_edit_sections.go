package main

import (
	"bytes"
	"encoding/json"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

type (
	labelValue   = contentfields.LabelValue
	billingEdit  = contentfields.BillingEdit
	catalogEdit  contentfields.CatalogEdit
	namingEdit   contentfields.NamingEdit
	politicsEdit contentfields.PoliticsEdit
)

func sectionEdit(raw json.RawMessage, patch any, valid func() bool, canCreate bool, initial string) (contentEdit, error) {
	if err := decodeObject(raw, patch); err != nil || !valid() {
		return nil, storage.ErrInvalid
	}
	fields, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	return func(current json.RawMessage) (json.RawMessage, error) {
		if len(current) == 0 {
			if !canCreate {
				return nil, storage.ErrMissing
			}
			if bytes.Equal(fields, []byte("{}")) {
				return nil, storage.ErrInvalid
			}
			if p, ok := patch.(*catalogEdit); ok && (p.Title == nil || p.Entries == nil) {
				return nil, storage.ErrInvalid
			}
			current = json.RawMessage(initial)
		}
		if p, ok := patch.(*catalogEdit); ok && p.Entries != nil {
			return mergeCatalogEntries(current, p)
		}
		return mergeFields(current, json.RawMessage(fields))
	}, nil
}

func mergeCatalogEntries(current json.RawMessage, patch *catalogEdit) (json.RawMessage, error) {
	fields, err := contentObject(current)
	if err != nil {
		return nil, err
	}
	var previous []json.RawMessage
	// Legacy malformed groups must still be repairable through a complete replacement.
	if err := json.Unmarshal(fields["entries"], &previous); err != nil {
		previous = nil
	}
	byID := make(map[string]json.RawMessage, len(previous))
	for _, row := range previous {
		var item struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(row, &item) == nil {
			byID[item.ID] = row
		}
	}
	entries := make([]json.RawMessage, len(*patch.Entries))
	for i, entry := range *patch.Entries {
		entries[i], err = replaceFields(byID[entry.ID], entry, "summary", "specs", "note", "source")
		if err != nil {
			return nil, err
		}
	}
	return mergeObjectFields(fields, struct {
		Title   *string           `json:"title,omitempty"`
		Entries []json.RawMessage `json:"entries"`
	}{patch.Title, entries}, nil)
}

func validFields(fields *[]labelValue) bool {
	if fields == nil {
		return true
	}
	for _, p := range *fields {
		if !validText(p.Label) || !validText(p.Value) {
			return false
		}
	}
	return true
}

func (p *catalogEdit) valid() bool {
	if p.Title != nil && !validText(*p.Title) {
		return false
	}
	if p.Entries == nil {
		return true
	}
	ids := map[string]bool{}
	for _, e := range *p.Entries {
		if !validID(e.ID) || ids[e.ID] || !validText(e.Title) || !validFields(&e.Specs) ||
			(e.Source != nil && (!validText(e.Source.Label) || !validURL(e.Source.URL, false))) {
			return false
		}
		ids[e.ID] = true
	}
	return true
}

func (p *namingEdit) valid() bool {
	if p.Rules != nil {
		for _, rule := range *p.Rules {
			if !validText(rule.Title) || !validText(rule.Text) {
				return false
			}
		}
	}
	if p.Examples != nil {
		for _, example := range *p.Examples {
			if !validText(example.Bad) || !validText(example.Good) {
				return false
			}
		}
	}
	return true
}

func (p *politicsEdit) valid() bool {
	if p.Updated != nil && !validDate(*p.Updated) {
		return false
	}
	if c := p.Compass; c != nil && (c.Economic < -10 || c.Economic > 10 || c.Social < -10 || c.Social > 10) {
		return false
	}
	if p.Sections == nil {
		return true
	}
	ids := map[string]bool{}
	for _, section := range *p.Sections {
		if !validID(section.ID) || ids[section.ID] || !validText(section.Title) || !validID(section.Color) || section.Items == nil {
			return false
		}
		ids[section.ID] = true
		for _, item := range section.Items {
			if !validText(item.Topic) || !validText(item.Position) {
				return false
			}
		}
	}
	return true
}
