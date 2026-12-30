package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"universe-api/internal/contentfields"
	"universe-api/internal/storage"
)

type (
	medicalRecord     = contentfields.MedicalRecord
	medicalAttachment = contentfields.MedicalAttachment
)

type medicalEntry struct {
	ID   string          `json:"id"`
	Body json.RawMessage `json:"body"`
}

var medicalID = regexp.MustCompile(`^record-[a-f0-9]{32}(-[1-9][0-9]*)?$`)

func readMedicalEntries(body json.RawMessage) (map[string]json.RawMessage, []medicalEntry, error) {
	fields, err := contentObject(body)
	if err != nil {
		return nil, nil, err
	}
	var timeline []json.RawMessage
	if raw := fields["timeline"]; len(raw) != 0 {
		if err := json.Unmarshal(raw, &timeline); err != nil {
			return nil, nil, err
		}
	}
	items := make([]medicalEntry, 0, len(timeline))
	counts := map[string]int{}
	for _, raw := range timeline {
		var record struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(raw, &record); err != nil {
			return nil, nil, err
		}
		if record.ID == "" {
			hash := sha256.Sum256(raw)
			key := hex.EncodeToString(hash[:16])
			counts[key]++
			record.ID = "record-" + key + "-" + strconv.Itoa(counts[key])
		}
		items = append(items, medicalEntry{record.ID, raw})
	}
	return fields, items, nil
}

func (a *universeAPI) medicalRecords(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "medicine") {
		return
	}
	offset, err1 := boundedNumber(r.URL.Query().Get("offset"), 0, 0, 1<<31-1)
	limit, err2 := boundedNumber(r.URL.Query().Get("limit"), 20, 1, 50)
	query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if err1 != nil || err2 != nil || len(query) > 200 {
		apiError(w, storage.ErrInvalid)
		return
	}
	item, err := a.db.ContentItem(r.Context(), principal(r).userID, storage.Medicine, "medicine")
	if err != nil && !errors.Is(err, storage.ErrMissing) {
		apiError(w, err)
		return
	}
	_, entries, err := readMedicalEntries(item.Body)
	if err != nil {
		apiError(w, err)
		return
	}
	if query != "" {
		entries = slices.DeleteFunc(entries, func(entry medicalEntry) bool {
			return !strings.Contains(strings.ToLower(string(entry.Body)), query)
		})
	}
	start, end := min(int(offset), len(entries)), min(int(offset+limit), len(entries))
	page := struct {
		Revision int64          `json:"revision"`
		Items    []medicalEntry `json:"items"`
		Next     int            `json:"nextOffset,omitempty"`
	}{Revision: item.Revision, Items: entries[start:end]}
	if end < len(entries) {
		page.Next = end
	}
	writeJSON(w, page)
}

func (a *universeAPI) patchMedicalRecord(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "medicine") {
		return
	}
	id := r.PathValue("id")
	var body struct {
		Revision   *int64             `json:"revision"`
		Record     *medicalRecord     `json:"record"`
		Attachment *medicalAttachment `json:"attachment"`
	}
	if err := decodeBody(w, r, maxBody, &body, true); err != nil {
		apiError(w, err)
		return
	}
	if !medicalID.MatchString(id) || !validRevision(body.Revision) || body.Record == nil ||
		!validDate(body.Record.Date) || !validID(body.Record.Topic) || !validText(body.Record.Title) || !validText(body.Record.Text) {
		apiError(w, storage.ErrInvalid)
		return
	}
	if attached := body.Attachment; attached != nil &&
		(attached.Name != body.Record.Document || !validText(attached.Name) || attached.URL == "" ||
			!validURL(attached.URL, true) || attached.Date != "" && !validDate(attached.Date)) {
		apiError(w, storage.ErrInvalid)
		return
	}
	request, err := mutationRequest(r)
	if err != nil {
		apiError(w, err)
		return
	}
	a.saveContent(w, r, request, storage.Medicine, "medicine", *body.Revision, nil, editMedicalRecord(id, *body.Record, body.Attachment))
}

func editMedicalRecord(id string, record medicalRecord, attachment *medicalAttachment) contentEdit {
	return func(current json.RawMessage) (json.RawMessage, error) {
		if len(current) == 0 {
			if record.Topic != "general" {
				return nil, storage.ErrInvalid
			}
			current = json.RawMessage(`{"topics":[{"id":"general","title":"Общее","color":"plain"}],"newDriveDocuments":[],"files":[]}`)
		}
		fields, entries, err := readMedicalEntries(current)
		if err != nil {
			return nil, err
		}
		var topics []struct {
			ID string `json:"id"`
		}
		if raw := fields["topics"]; len(raw) != 0 {
			if err := json.Unmarshal(raw, &topics); err != nil {
				return nil, err
			}
		}
		if !slices.ContainsFunc(topics, func(topic struct {
			ID string `json:"id"`
		},
		) bool {
			return topic.ID == record.Topic
		}) {
			return nil, storage.ErrInvalid
		}
		if record.Document != "" {
			if err := editMedicalAttachments(fields, record.Document, attachment); err != nil {
				return nil, err
			}
		}

		replacement := struct {
			ID string `json:"id"`
			medicalRecord
		}{id, record}
		idx := slices.IndexFunc(entries, func(item medicalEntry) bool { return item.ID == id })
		var previous json.RawMessage
		if idx >= 0 {
			previous = entries[idx].Body
		}
		raw, err := replaceFields(previous, replacement, "place", "document", "followup", "approx")
		if err != nil {
			return nil, err
		}
		if idx == -1 {
			// IDs with occurrence suffixes identify imported records only.
			if strings.Count(id, "-") != 1 {
				return nil, storage.ErrMissing
			}
			entries = append(entries, medicalEntry{id, raw})
		} else {
			entries[idx].Body = raw
		}
		timeline := make([]json.RawMessage, len(entries))
		for i, entry := range entries {
			// Persist every ID together so a sibling duplicate keeps its identity
			// when an earlier imported occurrence is edited.
			timeline[i], err = mergeFields(entry.Body, map[string]string{"id": entry.ID})
			if err != nil {
				return nil, err
			}
		}
		fields["timeline"], err = json.Marshal(timeline)
		if err != nil {
			return nil, err
		}
		return json.Marshal(fields)
	}
}

func editMedicalAttachments(fields map[string]json.RawMessage, name string, attachment *medicalAttachment) error {
	var documents []json.RawMessage
	if raw := fields["newDriveDocuments"]; len(raw) != 0 {
		if err := json.Unmarshal(raw, &documents); err != nil {
			return err
		}
	}
	for i, raw := range documents {
		var stored struct {
			Name string `json:"name"`
		}
		if err := json.Unmarshal(raw, &stored); err != nil {
			return err
		}
		if stored.Name != name {
			continue
		}
		if attachment == nil {
			return nil
		}
		var err error
		documents[i], err = mergeFields(raw, attachment)
		if err != nil {
			return err
		}
		fields["newDriveDocuments"], err = json.Marshal(documents)
		return err
	}
	if attachment == nil {
		return storage.ErrInvalid
	}
	raw, err := json.Marshal(attachment)
	if err != nil {
		return err
	}
	fields["newDriveDocuments"], err = json.Marshal(append(documents, raw))
	return err
}
