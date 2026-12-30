package main

import (
	"encoding/json"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

type (
	tripEdit     = contentfields.TripEdit[json.RawMessage]
	tripItem     contentfields.TripItem
	tripItemEdit contentfields.TripItemEdit[tripItem]
)

func editTrip(id string, p tripEdit) contentEdit {
	return func(current json.RawMessage) (json.RawMessage, error) {
		if len(current) == 0 && (p.Title == nil || p.From == nil || p.To == nil || p.Summary == nil) {
			return nil, storage.ErrInvalid
		}
		fields, err := contentObject(current)
		if err != nil {
			return nil, err
		}
		var previous struct {
			From string  `json:"from"`
			To   *string `json:"to"`
		}
		if len(current) != 0 {
			if err := json.Unmarshal(current, &previous); err != nil {
				return nil, err
			}
			if previous.To != nil && *previous.To == "" {
				previous.To = nil
			}
		}
		if p.From != nil {
			previous.From = *p.From
		}
		if p.To != nil {
			if err := json.Unmarshal(p.To, &previous.To); err != nil {
				return nil, storage.ErrInvalid
			}
		}
		if (p.Title != nil && !validText(*p.Title)) ||
			((p.From != nil || p.To != nil) && (!validDate(previous.From) ||
				(previous.To != nil && (!validDate(*previous.To) || *previous.To < previous.From)))) ||
			(p.Drive != nil && !validURL(*p.Drive, true)) ||
			(p.Color != nil && *p.Color != "" && !storage.ValidBlockColor(*p.Color)) ||
			(p.Icon != nil && *p.Icon != "" && !storage.ValidBlockIcon(*p.Icon)) {
			return nil, storage.ErrInvalid
		}
		if p.Color != nil && *p.Color == "" {
			delete(fields, "color")
			p.Color = nil
		}
		if p.Icon != nil && *p.Icon == "" {
			delete(fields, "icon")
			p.Icon = nil
		}
		if len(current) == 0 {
			fields["id"], err = json.Marshal(id)
			if err != nil {
				return nil, err
			}
		}
		// Event rows are authoritative; remove the archived copy on first edit.
		delete(fields, "items")
		current, err = json.Marshal(fields)
		if err != nil {
			return nil, err
		}
		return mergeFields(current, p)
	}
}

func (p tripItemEdit) apply(current json.RawMessage) (json.RawMessage, error) {
	if !validID(p.TripID) || !p.Item.valid() {
		return nil, storage.ErrInvalid
	}
	if len(current) == 0 {
		return json.Marshal(p)
	}
	var old struct {
		TripID string          `json:"tripId"`
		Item   json.RawMessage `json:"item"`
	}
	if err := json.Unmarshal(current, &old); err != nil {
		return nil, err
	}
	if old.TripID != p.TripID {
		return nil, storage.ErrInvalid
	}
	item, err := replaceFields(old.Item, p.Item, "documents", "date", "from", "to", "dep", "arr",
		"arrDate", "fromMap", "toMap", "carrier", "number", "name", "city", "time", "title", "note", "map")
	if err != nil {
		return nil, err
	}
	return mergeFields(current, map[string]json.RawMessage{"item": item})
}

func (p tripItem) valid() bool {
	seenDocs := map[string]bool{}
	if len(p.Documents) > 8 || len(p.Documents) > 0 && p.Kind != "flight" && p.Kind != "hotel" {
		return false
	}
	for _, doc := range p.Documents {
		if !validText(doc.Label) || len(doc.Label) > 200 || doc.URL == "" || !validURL(doc.URL, true) || seenDocs[doc.URL] {
			return false
		}
		seenDocs[doc.URL] = true
	}
	if !validURL(p.Map, false) || !validURL(p.FromMap, false) || !validURL(p.ToMap, false) ||
		(p.Date != "" && !validDate(p.Date)) || !validClock(p.Dep) || !validClock(p.Arr) || !validClock(p.Time) {
		return false
	}
	switch p.Kind {
	case "flight", "train", "bus", "ferry":
		return p.Date != "" && validText(p.From) && validText(p.To) &&
			(p.ArrDate == "" || validDate(p.ArrDate) && p.ArrDate >= p.Date) &&
			p.Name == "" && p.Title == "" && p.City == "" && p.Time == "" && p.Map == ""
	case "hotel", "event", "other":
		if p.From != "" || p.Dep != "" || p.Arr != "" || p.ArrDate != "" || p.Carrier != "" ||
			p.Number != "" || p.FromMap != "" || p.ToMap != "" {
			return false
		}
		switch p.Kind {
		case "hotel":
			return p.Date != "" && validDate(p.To) && p.To >= p.Date && validText(p.Name) && p.Title == "" && p.Time == ""
		case "event":
			return p.Date != "" && validText(p.Name) && p.Title == "" && p.To == ""
		default:
			return validText(p.Title) && p.To == "" && p.Name == "" && p.Time == "" && p.City == ""
		}
	}
	return false
}
