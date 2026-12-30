package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"universe-api/internal/storage"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type ContentKind string

type ContentInput struct {
	Kind ContentKind `json:"kind" jsonschema:"One of document, trip, event, medicine, billing, catalog, naming, politics, phrasebook."`
}

func (c ContentInput) kind() (string, error) {
	if !storage.ContentKind(c.Kind).Valid() {
		return "", errors.New("unsupported content kind")
	}
	return string(c.Kind), nil
}

type ContentID struct {
	ContentInput
	ID string `json:"id" jsonschema:"Stable record ID from list/search; singleton sections use their kind as the ID."`
}

func (c ContentID) path() (string, string, error) {
	kind, err := c.kind()
	if err != nil {
		return "", "", err
	}
	if !validID(c.ID) {
		return "", "", errors.New("invalid record ID")
	}
	return kind, "/content/" + kind + "/" + c.ID, nil
}

const (
	defaultPageSize = 5
	maxPageSize     = 10
	maxCursorBytes  = 1024
)

type PageInput struct {
	Limit  int    `json:"limit,omitempty" jsonschema:"Page size 1 to 10; default 5."`
	Cursor string `json:"cursor,omitempty" jsonschema:"Opaque nextCursor from the previous page of the same query."`
}

func (p PageInput) size() (int, error) {
	if p.Limit < 0 || p.Limit > maxPageSize || len(p.Cursor) > maxCursorBytes {
		return 0, errors.New("invalid page size or cursor")
	}
	if p.Limit == 0 {
		return defaultPageSize, nil
	}
	return p.Limit, nil
}

type ListInput struct {
	ContentInput
	PageInput
	TripID string `json:"tripId,omitempty" jsonschema:"Filter events by the ID of their parent trip."`
}

func (i ListInput) filter() (string, int, error) {
	kind, err := i.kind()
	if err != nil {
		return "", 0, err
	}
	if i.TripID != "" && (kind != "event" || !validID(i.TripID)) {
		return "", 0, errors.New("tripId can only filter events and must be a valid ID")
	}
	size, err := i.size()
	return kind, size, err
}

type SearchInput struct {
	ListInput
	Query string `json:"query" jsonschema:"Case-insensitive search text, no more than 200 bytes."`
}

type Record struct {
	Kind      string         `json:"kind"`
	ID        string         `json:"id"`
	SortOrder int            `json:"sortOrder"`
	Body      map[string]any `json:"body"`
	Revision  int64          `json:"revision"`
}

type RecordPage struct {
	Items      []Record `json:"items"`
	NextCursor string   `json:"nextCursor,omitempty"`
}

func (s *Service) list(ctx context.Context, input ListInput) (RecordPage, error) {
	kind, size, err := input.filter()
	if err != nil {
		return RecordPage{}, err
	}
	query := url.Values{"limit": {strconv.Itoa(size)}}
	if input.Cursor != "" {
		query.Set("cursor", input.Cursor)
	}
	if input.TripID != "" {
		query.Set("tripId", input.TripID)
	}
	var output RecordPage
	err = s.read(ctx, "read:"+kind, http.MethodGet, "/content/"+kind, query, nil, &output)
	return output, err
}

func (s *Service) get(ctx context.Context, input ContentID) (Record, error) {
	kind, path, err := input.path()
	if err != nil {
		return Record{}, err
	}
	var output Record
	err = s.read(ctx, "read:"+kind, http.MethodGet, path, nil, nil, &output)
	return output, err
}

func (s *Service) search(ctx context.Context, input SearchInput) (RecordPage, error) {
	kind, size, err := input.filter()
	if err != nil {
		return RecordPage{}, err
	}
	input.Query = strings.TrimSpace(input.Query)
	if input.Query == "" || len(input.Query) > 200 {
		return RecordPage{}, errors.New("search text must be 1 to 200 bytes")
	}
	body := struct {
		Kind   string `json:"kind"`
		Query  string `json:"q"`
		Limit  int    `json:"limit"`
		Cursor string `json:"cursor,omitempty"`
		TripID string `json:"tripId,omitempty"`
	}{kind, input.Query, size, input.Cursor, input.TripID}
	var output RecordPage
	err = s.read(ctx, "read:"+kind, http.MethodPost, "/search", nil, body, &output)
	return output, err
}

type HistoryInput struct {
	ContentID
	Before int64 `json:"before,omitempty" jsonschema:"nextBefore from the previous page."`
	Limit  int   `json:"limit,omitempty" jsonschema:"Page size 1 to 10; default 5."`
}

type HistoryPage struct {
	Items      []storage.HistoryEntry `json:"items"`
	NextBefore int64                  `json:"nextBefore,omitempty"`
}

func (s *Service) history(ctx context.Context, input HistoryInput) (HistoryPage, error) {
	kind, path, err := input.path()
	if err != nil {
		return HistoryPage{}, err
	}
	size, err := (PageInput{Limit: input.Limit}).size()
	if err != nil || input.Before < 0 {
		return HistoryPage{}, errors.New("invalid history page")
	}
	q := url.Values{"limit": {strconv.Itoa(size)}}
	if input.Before > 0 {
		q.Set("before", strconv.FormatInt(input.Before, 10))
	}
	var output HistoryPage
	err = s.read(ctx, "history:"+kind, http.MethodGet, path+"/history", q, nil, &output)
	return output, err
}

type Change struct {
	Revision       int64  `json:"revision" jsonschema:"Expected current revision. Use 0 only when creating a new content record."`
	IdempotencyKey string `json:"idempotencyKey" jsonschema:"Unique client key up to 128 bytes; reuse only for an identical retry."`
}

type RollbackInput struct {
	ContentID
	Change
	TargetRevision int64 `json:"targetRevision" jsonschema:"Earlier revision from history to restore. For a newly created document or phrasebook, use 0 to restore its previous absence."`
}

func (s *Service) rollback(ctx context.Context, input RollbackInput) (Revision, error) {
	kind, path, err := input.path()
	if err != nil {
		return Revision{}, err
	}
	if input.TargetRevision < 0 || input.TargetRevision >= input.Revision || input.TargetRevision == 0 && kind != "document" && kind != "phrasebook" {
		return Revision{}, errors.New("target must be an earlier revision, or zero for a document or phrasebook created by the API")
	}
	body := struct {
		Revision int64 `json:"revision"`
		Target   int64 `json:"targetRevision"`
	}{input.Revision, input.TargetRevision}
	return s.mutate(ctx, "rollback:"+kind, http.MethodPost, path+"/rollback", input.IdempotencyKey, body)
}

func register[I, O any](server *mcp.Server, name, description string, mutating, destructive bool, run func(context.Context, I) (O, error)) {
	registerTool(server, &mcp.Tool{
		Name: name, Description: description,
		Annotations: &mcp.ToolAnnotations{
			ReadOnlyHint: !mutating, IdempotentHint: mutating,
			DestructiveHint: &destructive,
		},
	}, run)
}

func registerTravelTool[I, O any](server *mcp.Server, name, description string, run func(context.Context, I) (O, error)) {
	schema, err := jsonschema.For[I](nil)
	if err != nil {
		panic(err) // All schemas come from compile-time Go types.
	}
	schema.Properties["kind"].Enum = []any{"trip", "event"}
	schema.Properties["kind"].Description = "trip for a trip, event for an itinerary item such as a flight or hotel."
	if limit := schema.Properties["limit"]; limit != nil {
		limit.Minimum = new(0.0)
		limit.Default = json.RawMessage(strconv.Itoa(defaultPageSize))
		limit.Description = "Requested page size. Omit or use zero for 5 records. Requests above 10 return at most 10 records per page."
		cursor := schema.Properties["cursor"]
		cursor.MaxLength = new(maxCursorBytes)
		cursor.Description = "Omit on the first page. For the next page, pass the previous response's nextCursor unchanged with the same filters."
	}
	registerTool(server, &mcp.Tool{
		Name: name, Description: description, InputSchema: schema,
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, DestructiveHint: new(false), OpenWorldHint: new(false)},
		Meta:        mcp.Meta{"securitySchemes": []any{map[string]any{"type": "oauth2", "scopes": []string{storage.TravelReadScope}}}},
	}, run)
}

func registerTool[I, O any](server *mcp.Server, tool *mcp.Tool, run func(context.Context, I) (O, error)) {
	mcp.AddTool(server, tool, func(ctx context.Context, _ *mcp.CallToolRequest, input I) (*mcp.CallToolResult, O, error) {
		ctx, cancel := toolRequestContext(ctx)
		defer cancel()
		output, err := run(ctx, input)
		return nil, output, err
	})
}

func (s *Service) registerTools(server *mcp.Server) {
	if s.api.token == "" {
		register(server, "list_flashcards", "Read study cards in creation order, optionally filtered by exact deck and front. Returns text, examples and image descriptions. Continue with nextAfter. Check deck and front after an uncertain creation before retrying. Requires read:flashcard.", false, false, s.listFlashcards)
		register(server, "create_flashcard", "Create one study card on the connected account's Flashcards page. You author all content. Supply deck, front and back as plain text. Optionally include a PNG/JPEG image, pronunciation, hint, examples with highlights and translations, a note and a color accent. Universe displays the supplied material without generating or fetching content. Requires write:flashcard.", true, false, s.createFlashcard)
	}
	register(server, "list_space_sections", "List custom navigation sections in the current space. Requires read:page.", false, false, s.listSpaceSections)
	register(server, "upsert_space_section", "Create or update a custom navigation section with any title. Supply id for idempotent retries, or omit id to generate a URL-safe slug from the title. Requires write:page.", true, true, s.upsertSpaceSection)
	register(server, "delete_space_section", "Delete a custom navigation section by id. Pages in it remain available without a section. Requires write:page.", true, true, s.deleteSpaceSection)
	register(server, "list_space_pages", "List custom pages in the current space, optionally filtered by sectionId. Requires read:page.", false, false, s.listSpacePages)
	register(server, "get_space_page", "Read a custom page and its Markdown content by id. Requires read:page.", false, false, s.getSpacePage)
	register(server, "upsert_space_page", "Create or update a custom page with any title (such as General, Medicine, Cooking, or a new name), optional Phosphor navigation icon, and Markdown content or composite blocks. Supply id for idempotent retries, or omit id to derive a URL slug from the title. Returns the page and its direct path /p/<id>/. Requires write:page.", true, true, s.upsertSpacePage)
	register(server, "delete_space_page", "Permanently delete a custom page and its content by id. Requires write:page.", true, true, s.deleteSpacePage)
	register(server, "list_widgets", "List built-in widgets available for composite page blocks and whether the current account has data for each widget. Requires read:page.", false, false, s.listWidgets)
	register(server, "upsert_page_block", "Insert or update a single block (markdown, widget, or group) on a custom page by block.id. Optionally position it before beforeBlockId and guard with expectedRevision. Requires write:page.", true, true, s.upsertPageBlock)
	register(server, "delete_page_block", "Remove a single block from a custom page by blockId. Optionally guard with expectedRevision. Requires write:page.", true, true, s.deletePageBlock)
	register(server, "reorder_page_blocks", "Reorder all blocks on a custom page by supplying the complete ordered list of blockIds. Optionally guard with expectedRevision. Requires write:page.", true, true, s.reorderPageBlocks)
	register(server, "list_content", "List one authorized kind of Universe content. For travel items use event with tripId. Repeat with nextCursor.", false, false, s.list)
	register(server, "get_content", "Read a record and its current revision. For naming rules read kind naming and id naming.", false, false, s.get)
	register(server, "search_content", "Search text within one authorized content kind, with pagination. For individual medical records use list_medical_records with query.", false, false, s.search)
	register(server, "list_medical_records", "List individual timeline records and the shared medicine revision. Use query for search and nextOffset for the next page.", false, false, s.medicalRecords)
	if storage.PhrasebookEnabled {
		register(server, "upsert_phrasebook", "Create the personal phrasebook with baseLanguageTag, or replace supplied language/category lists in display order. Preserve stable IDs. Read phrasebook/phrasebook first.", true, true, s.upsertPhrasebook)
		register(server, "update_phrasebook_phrase", "Update a phrase at the book revision. Supply create for a new ID, remove to delete, or the complete phrase. Keep every variant ID or list it in removedVariantIds. beforeId and moveToEnd are exclusive.", true, true, s.editPhrase)
	}
	register(server, "upsert_document", "Create a document record with a manifest, or patch its metadata and Drive link at the expected revision. The Drive file itself is unchanged.", true, true, patch[documentEdit](s, "document"))
	register(server, "upsert_trip", "Create or patch a trip by stable ID. A new trip needs title, from and summary. Omit to for an open-ended new trip or set clearEndDate on an edit.", true, true, s.upsertTrip)
	register(server, "upsert_trip_item", "Create or replace one typed trip item. Supply tripId and an item kind: flight, train, bus, ferry, hotel, event, or other. Use item.documents for flight tickets and hotel vouchers.", true, true, patch[tripItemEdit](s, "event"))
	register(server, "upsert_medical_record", "Create or edit a medical timeline entry using the current medicine revision. For the first entry in an empty section use revision 0 and topic general. For a new entry use record- plus 32 random hex characters. Transcribe source facts only.", true, true, s.upsertMedicalRecord)
	register(server, "update_naming_rules", "Replace supplied naming rules and/or examples at the current naming revision. Read naming/naming first. Use revision 0 to create an absent section.", true, true, sectionPatch[namingEdit](s, "naming"))
	register(server, "update_billing", "Update supplied fields of the singleton billing section at the current revision, or create it at revision 0.", true, true, sectionPatch[billingEdit](s, "billing"))
	register(server, "upsert_catalog", "Create or patch one catalog category. A new category needs title and entries.", true, true, patch[catalogEdit](s, "catalog"))
	register(server, "update_politics", "Update supplied fields of the singleton politics section at the current revision, or create it at revision 0.", true, true, sectionPatch[politicsEdit](s, "politics"))
	register(server, "content_history", "List previous revisions for one record. For the medical timeline use medicine/medicine.", false, false, s.history)
	register(server, "rollback_content", "Restore an earlier revision from content_history by creating a new revision. Check the affected record first.", true, true, s.rollback)
}
