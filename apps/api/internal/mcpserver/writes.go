package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"universe-api/internal/contentfields"
)

type PatchFields[T any] struct {
	Change
	SortOrder *int `json:"sortOrder,omitempty" jsonschema:"Optional display order from 0 to 1000000."`
	Fields    T    `json:"fields" jsonschema:"Fields of the record to update."`
}

type PatchInput[T any] struct {
	PatchFields[T]
	ID string `json:"id" jsonschema:"Stable ID for this record."`
}

func (s *Service) patch(ctx context.Context, kind, id string, change Change, order *int, fields any) (Revision, error) {
	if !validID(id) || change.Revision < 0 || (order != nil && (*order < 0 || *order > 1_000_000)) {
		return Revision{}, errors.New("invalid ID, revision or sort order")
	}
	raw, err := json.Marshal(fields)
	if err != nil || string(raw) == "{}" {
		return Revision{}, errors.New("supply at least one field to update")
	}
	body := struct {
		Revision  int64           `json:"revision"`
		SortOrder *int            `json:"sortOrder,omitempty"`
		Fields    json.RawMessage `json:"fields"`
	}{change.Revision, order, raw}
	return s.mutate(ctx, "write:"+kind, http.MethodPatch, "/content/"+kind+"/"+id, change.IdempotencyKey, body)
}

func patch[T any](s *Service, kind string) func(context.Context, PatchInput[T]) (Revision, error) {
	return func(ctx context.Context, input PatchInput[T]) (Revision, error) {
		return s.patch(ctx, kind, input.ID, input.Change, input.SortOrder, input.Fields)
	}
}

func sectionPatch[T any](s *Service, kind string) func(context.Context, PatchFields[T]) (Revision, error) {
	return func(ctx context.Context, input PatchFields[T]) (Revision, error) {
		return s.patch(ctx, kind, kind, input.Change, input.SortOrder, input.Fields)
	}
}

type TripInput struct {
	PatchInput[tripEdit]
	ClearEndDate bool `json:"clearEndDate,omitempty" jsonschema:"Set an existing trip's end date to null; cannot be used with fields.to."`
}

func (s *Service) upsertTrip(ctx context.Context, input TripInput) (Revision, error) {
	clear := input.ClearEndDate || (input.Revision == 0 && input.Fields.To == nil)
	if clear && input.Fields.To != nil {
		return Revision{}, errors.New("supply an end date or clear it")
	}
	if !clear {
		return s.patch(ctx, "trip", input.ID, input.Change, input.SortOrder, input.Fields)
	}
	fields := struct {
		tripEdit
		To *string `json:"to"`
	}{tripEdit: input.Fields}
	return s.patch(ctx, "trip", input.ID, input.Change, input.SortOrder, fields)
}

const medicalRecordsPath = "/content/medicine/medicine/records"

type MedicalListInput struct {
	Limit  int    `json:"limit,omitempty" jsonschema:"Page size 1 to 10; default 5."`
	Offset int    `json:"offset,omitempty" jsonschema:"nextOffset from the previous page of the same query."`
	Query  string `json:"query,omitempty" jsonschema:"Optional case-insensitive text query up to 200 bytes."`
}

type MedicalEntry struct {
	ID   string         `json:"id"`
	Body map[string]any `json:"body"`
}

type MedicalPage struct {
	Revision   int64          `json:"revision"`
	Items      []MedicalEntry `json:"items"`
	NextOffset int            `json:"nextOffset,omitempty"`
}

func (s *Service) medicalRecords(ctx context.Context, input MedicalListInput) (MedicalPage, error) {
	limit, err := (PageInput{Limit: input.Limit}).size()
	if err != nil || input.Offset < 0 || input.Offset > 1<<31-1 || len(input.Query) > 200 {
		return MedicalPage{}, errors.New("invalid medical records page or query")
	}
	q := url.Values{"limit": {strconv.Itoa(limit)}, "offset": {strconv.Itoa(input.Offset)}}
	if text := strings.TrimSpace(input.Query); text != "" {
		q.Set("q", text)
	}
	var output MedicalPage
	err = s.read(ctx, "read:medicine", http.MethodGet, medicalRecordsPath, q, nil, &output)
	return output, err
}

type MedicalWriteInput struct {
	Change
	ID         string             `json:"id" jsonschema:"Existing entry ID or record- followed by 32 random lowercase hex characters."`
	Record     medicalRecord      `json:"record"`
	Attachment *medicalAttachment `json:"attachment,omitempty" jsonschema:"Optional authorized Drive link with the same name as record.document."`
}

func (s *Service) upsertMedicalRecord(ctx context.Context, input MedicalWriteInput) (Revision, error) {
	if !validID(input.ID) || input.Revision <= 0 {
		return Revision{}, errors.New("medical writes need a valid entry ID and the current medicine revision")
	}
	body := struct {
		Revision   int64              `json:"revision"`
		Record     medicalRecord      `json:"record"`
		Attachment *medicalAttachment `json:"attachment,omitempty"`
	}{input.Revision, input.Record, input.Attachment}
	return s.mutate(ctx, "write:medicine", http.MethodPatch, medicalRecordsPath+"/"+input.ID, input.IdempotencyKey, body)
}

type phraseInput struct {
	Change
	ID string `json:"id"`
	contentfields.PhraseChange
}

func (s *Service) editPhrase(ctx context.Context, input phraseInput) (Revision, error) {
	if !validID(input.ID) || input.Revision < 0 {
		return Revision{}, errors.New("invalid phrase ID or revision")
	}
	body := struct {
		Revision int64 `json:"revision"`
		contentfields.PhraseChange
	}{input.Revision, input.PhraseChange}
	return s.mutate(ctx, "write:phrasebook", http.MethodPatch, "/content/phrasebook/phrasebook/phrases/"+url.PathEscape(input.ID), input.IdempotencyKey, body)
}

type phrasebookInput struct {
	Change
	Fields contentfields.PhrasebookFields `json:"fields"`
}

func (s *Service) upsertPhrasebook(ctx context.Context, input phrasebookInput) (Revision, error) {
	return s.patch(ctx, "phrasebook", "phrasebook", input.Change, nil, input.Fields)
}
