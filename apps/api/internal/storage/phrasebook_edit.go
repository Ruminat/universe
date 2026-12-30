package storage

import (
	"bytes"
	"encoding/json"
	"slices"
	"universe-api/internal/contentfields"
)

// Merge typed patches into the stored objects by ID. UseNumber keeps extension
// fields from future clients lossless, even beyond JavaScript's integer range.
type bookObject = map[string]any

func readBookObject(raw json.RawMessage) (bookObject, error) {
	var o bookObject
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&o); err != nil {
		return nil, err
	}
	return o, nil
}

func typedBookObject(value any) (bookObject, error) {
	raw, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return readBookObject(raw)
}

func readBookList(o bookObject, key string) ([]bookObject, error) {
	if o[key] == nil {
		return nil, nil
	}
	values, ok := o[key].([]any)
	if !ok {
		return nil, ErrInvalid
	}
	items := make([]bookObject, 0, len(values))
	for _, value := range values {
		item, ok := value.(bookObject)
		if !ok {
			return nil, ErrInvalid
		}
		items = append(items, item)
	}
	return items, nil
}

func mergeBookList[T any](parent bookObject, key string, items []T, optional ...string) error {
	old, err := readBookList(parent, key)
	if err != nil {
		return err
	}
	byID := map[string]bookObject{}
	for _, item := range old {
		id, ok := item["id"].(string)
		if !ok {
			return ErrInvalid
		}
		byID[id] = item
	}
	next := make([]bookObject, 0, len(items))
	for _, item := range items {
		fields, err := typedBookObject(item)
		if err != nil {
			return err
		}
		id, ok := fields["id"].(string)
		if !ok {
			return ErrInvalid
		}
		if existing := byID[id]; existing != nil {
			for _, k := range optional {
				delete(existing, k)
			}
			for k, v := range fields {
				existing[k] = v
			}
			fields = existing
		}
		next = append(next, fields)
	}
	parent[key] = next
	return nil
}

func EditPhrasebook(current json.RawMessage, p contentfields.PhrasebookFields) (json.RawMessage, error) {
	if p.BaseLanguageTag == nil && p.Languages == nil && p.Categories == nil {
		return nil, ErrInvalid
	}
	o := bookObject{"languages": []any{}, "categories": []any{}, "phrases": []any{}}
	if len(current) > 0 {
		existing, err := readBookObject(current)
		if err != nil {
			return nil, err
		}
		o = existing
	} else if p.BaseLanguageTag == nil {
		return nil, ErrInvalid
	}
	if p.BaseLanguageTag != nil {
		tag, err := canonicalTag(*p.BaseLanguageTag)
		if err != nil {
			return nil, err
		}
		if len(current) > 0 && o["baseLanguageTag"] != tag {
			return nil, ErrInvalid
		}
		o["baseLanguageTag"] = tag
	}
	if p.Languages != nil {
		langs := slices.Clone(*p.Languages)
		for i := range langs {
			tag, err := canonicalTag(langs[i].Tag)
			if err != nil {
				return nil, err
			}
			langs[i].Tag = tag
		}
		if err := mergeBookList(o, "languages", langs); err != nil {
			return nil, err
		}
	}
	if p.Categories != nil {
		if err := mergeBookList(o, "categories", *p.Categories); err != nil {
			return nil, err
		}
	}
	return json.Marshal(o)
}

func replaceVariants(phrase bookObject, patch contentfields.PhraseChange) error {
	old, err := readBookList(phrase, "variants")
	if err != nil {
		return err
	}
	removed := map[string]bool{}
	for _, id := range patch.RemovedVariantIDs {
		if !addBookID(removed, id) {
			return ErrInvalid
		}
	}
	kept := map[string]bool{}
	for _, v := range patch.Phrase.Variants {
		if removed[v.ID] || !addBookID(kept, v.ID) {
			return ErrInvalid
		}
	}
	for _, v := range old {
		id, ok := v["id"].(string)
		if !ok || !kept[id] && !removed[id] {
			return ErrInvalid
		}
		delete(removed, id)
	}
	if len(removed) > 0 {
		return ErrInvalid
	}
	return mergeBookList(phrase, "variants", patch.Phrase.Variants, "register", "usageNote")
}

func EditPhrase(current json.RawMessage, id string, p contentfields.PhraseChange) (json.RawMessage, error) {
	if len(current) == 0 {
		return nil, ErrMissing
	}
	o, err := readBookObject(current)
	if err != nil {
		return nil, err
	}
	phrases, err := readBookList(o, "phrases")
	if err != nil {
		return nil, err
	}
	index := slices.IndexFunc(phrases, func(o bookObject) bool { return o["id"] == id })
	if p.Remove {
		if p.Phrase != nil || p.Create || p.BeforeID != "" || p.MoveToEnd || len(p.RemovedVariantIDs) > 0 {
			return nil, ErrInvalid
		}
		if index < 0 {
			return nil, ErrMissing
		}
		o["phrases"] = slices.Delete(phrases, index, index+1)
		return json.Marshal(o)
	}
	if p.Phrase == nil || p.Phrase.Variants == nil || p.BeforeID != "" && (p.MoveToEnd || p.BeforeID == id) {
		return nil, ErrInvalid
	}
	if index < 0 && !p.Create {
		return nil, ErrMissing
	}
	if index >= 0 && p.Create {
		return nil, ErrConflict
	}
	phrase := bookObject{"id": id}
	if index >= 0 {
		phrase = phrases[index]
		phrases = slices.Delete(phrases, index, index+1)
	}
	if err := replaceVariants(phrase, p); err != nil {
		return nil, err
	}
	position := len(phrases)
	if p.BeforeID != "" {
		position = slices.IndexFunc(phrases, func(other bookObject) bool {
			return other["id"] == p.BeforeID && other["categoryId"] == p.Phrase.CategoryID
		})
		if position < 0 {
			return nil, ErrInvalid
		}
	} else if index >= 0 && !p.MoveToEnd && phrase["categoryId"] == p.Phrase.CategoryID {
		position = index
	}
	phrase["meaning"], phrase["categoryId"] = p.Phrase.Meaning, p.Phrase.CategoryID
	if p.Phrase.Context == "" {
		delete(phrase, "context")
	} else {
		phrase["context"] = p.Phrase.Context
	}
	o["phrases"] = slices.Insert(phrases, position, phrase)
	return json.Marshal(o)
}
