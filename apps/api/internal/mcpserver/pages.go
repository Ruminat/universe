package mcpserver

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"universe-api/internal/storage"
)

type EmptyInput struct{}

type SpaceSectionsResult struct {
	Sections []storage.SpaceSection `json:"sections"`
}

type UpsertSpaceSectionInput struct {
	ID        string `json:"id,omitempty" jsonschema:"Optional stable slug ID. Omit to derive a URL-safe ID from the title."`
	Title     string `json:"title" jsonschema:"Display title of the navigation section."`
	SortOrder *int   `json:"sortOrder,omitempty" jsonschema:"Optional display order."`
}

type SpaceIDInput struct {
	ID string `json:"id" jsonschema:"Stable slug ID."`
}

type DeletedResult struct {
	Deleted bool `json:"deleted"`
}

type ListSpacePagesInput struct {
	SectionID string `json:"sectionId,omitempty" jsonschema:"Optional section ID to filter pages."`
}

type SpacePagesResult struct {
	Pages []storage.SpacePageSummary `json:"pages"`
}

type UpsertSpacePageInput struct {
	ID               string               `json:"id,omitempty" jsonschema:"Optional stable slug ID for the page URL /p/<id>/. Omit to derive from the title."`
	SectionID        *string              `json:"sectionId,omitempty" jsonschema:"Optional section ID to place the page in, or empty string to remove from a section."`
	Title            string               `json:"title" jsonschema:"Display title of the page, for example General, Medicine, Cooking, or any custom name."`
	Description      *string              `json:"description,omitempty" jsonschema:"Optional short description shown in mobile navigation."`
	Icon             *string              `json:"icon,omitempty" jsonschema:"Optional Phosphor icon name (kebab-case, e.g. house, airplane, book-open) shown in navigation. Empty string resets to default."`
	Content          *string              `json:"content,omitempty" jsonschema:"Markdown content of the page."`
	Blocks           *[]storage.PageBlock `json:"blocks,omitempty" jsonschema:"Optional ordered list of composite page blocks (markdown, widget, or group)."`
	SortOrder        *int                 `json:"sortOrder,omitempty" jsonschema:"Optional display order."`
	ExpectedRevision *int64               `json:"expectedRevision,omitempty" jsonschema:"Optional expected current page revision for optimistic concurrency."`
}

type WidgetsResult struct {
	Widgets []storage.WidgetDescriptor `json:"widgets"`
}

type UpsertPageBlockInput struct {
	PageID           string            `json:"pageId" jsonschema:"Stable slug ID of the target page."`
	Block            storage.PageBlock `json:"block" jsonschema:"Block definition (id, type, and type-specific fields)."`
	BeforeBlockID    string            `json:"beforeBlockId,omitempty" jsonschema:"Optional existing block ID to insert or move this block before."`
	ExpectedRevision *int64            `json:"expectedRevision,omitempty" jsonschema:"Optional expected current page revision for optimistic concurrency."`
}

type DeletePageBlockInput struct {
	PageID           string `json:"pageId" jsonschema:"Stable slug ID of the target page."`
	BlockID          string `json:"blockId" jsonschema:"Stable slug ID of the block to delete."`
	ExpectedRevision *int64 `json:"expectedRevision,omitempty" jsonschema:"Optional expected current page revision for optimistic concurrency."`
}

type ReorderPageBlocksInput struct {
	PageID           string   `json:"pageId" jsonschema:"Stable slug ID of the target page."`
	BlockIDs         []string `json:"blockIds" jsonschema:"Complete ordered list of all block IDs currently on the page."`
	ExpectedRevision *int64   `json:"expectedRevision,omitempty" jsonschema:"Optional expected current page revision for optimistic concurrency."`
}

type SpacePageResult struct {
	storage.SpacePage
	Path string `json:"path"`
}

func (s *Service) listSpaceSections(ctx context.Context, _ EmptyInput) (SpaceSectionsResult, error) {
	var out SpaceSectionsResult
	err := s.read(ctx, storage.PageReadScope, http.MethodGet, "/sections", nil, nil, &out)
	return out, err
}

func (s *Service) upsertSpaceSection(ctx context.Context, input UpsertSpaceSectionInput) (storage.SpaceSection, error) {
	if input.ID != "" && !storage.ValidSpaceID(input.ID) {
		return storage.SpaceSection{}, errors.New("invalid section ID")
	}
	method, path := http.MethodPost, "/sections"
	if input.ID != "" {
		method, path = http.MethodPut, "/sections/"+input.ID
	}
	var out storage.SpaceSection
	err := s.read(ctx, storage.PageWriteScope, method, path, nil, storage.SpaceSectionInput{
		ID: input.ID, Title: input.Title, SortOrder: input.SortOrder,
	}, &out)
	return out, err
}

func (s *Service) deleteSpaceSection(ctx context.Context, input SpaceIDInput) (DeletedResult, error) {
	if !storage.ValidSpaceID(input.ID) {
		return DeletedResult{}, errors.New("invalid section ID")
	}
	var out DeletedResult
	err := s.read(ctx, storage.PageWriteScope, http.MethodDelete, "/sections/"+input.ID, nil, nil, &out)
	return out, err
}

func (s *Service) listSpacePages(ctx context.Context, input ListSpacePagesInput) (SpacePagesResult, error) {
	q := url.Values{}
	if input.SectionID != "" {
		if !storage.ValidSpaceID(input.SectionID) {
			return SpacePagesResult{}, errors.New("invalid section ID")
		}
		q.Set("sectionId", input.SectionID)
	}
	var out SpacePagesResult
	err := s.read(ctx, storage.PageReadScope, http.MethodGet, "/pages", q, nil, &out)
	return out, err
}

func (s *Service) getSpacePage(ctx context.Context, input SpaceIDInput) (SpacePageResult, error) {
	if !storage.ValidSpaceID(input.ID) {
		return SpacePageResult{}, errors.New("invalid page ID")
	}
	var page storage.SpacePage
	err := s.read(ctx, storage.PageReadScope, http.MethodGet, "/pages/"+input.ID, nil, nil, &page)
	if err != nil {
		return SpacePageResult{}, err
	}
	return SpacePageResult{SpacePage: page, Path: "/p/" + page.ID + "/"}, nil
}

func (s *Service) upsertSpacePage(ctx context.Context, input UpsertSpacePageInput) (SpacePageResult, error) {
	if input.ID != "" && !storage.ValidSpaceID(input.ID) {
		return SpacePageResult{}, errors.New("invalid page ID")
	}
	method, path := http.MethodPost, "/pages"
	if input.ID != "" {
		method, path = http.MethodPut, "/pages/"+input.ID
	}
	var page storage.SpacePage
	err := s.read(ctx, storage.PageWriteScope, method, path, nil, storage.SpacePageInput{
		ID:               input.ID,
		SectionID:        input.SectionID,
		Title:            input.Title,
		Description:      input.Description,
		Icon:             input.Icon,
		Content:          input.Content,
		Blocks:           input.Blocks,
		SortOrder:        input.SortOrder,
		ExpectedRevision: input.ExpectedRevision,
	}, &page)
	if err != nil {
		return SpacePageResult{}, err
	}
	return SpacePageResult{SpacePage: page, Path: "/p/" + page.ID + "/"}, nil
}

func (s *Service) deleteSpacePage(ctx context.Context, input SpaceIDInput) (DeletedResult, error) {
	if !storage.ValidSpaceID(input.ID) {
		return DeletedResult{}, errors.New("invalid page ID")
	}
	var out DeletedResult
	err := s.read(ctx, storage.PageWriteScope, http.MethodDelete, "/pages/"+input.ID, nil, nil, &out)
	return out, err
}

func (s *Service) listWidgets(ctx context.Context, _ EmptyInput) (WidgetsResult, error) {
	var out WidgetsResult
	err := s.read(ctx, storage.PageReadScope, http.MethodGet, "/widgets", nil, nil, &out)
	return out, err
}

func (s *Service) upsertPageBlock(ctx context.Context, input UpsertPageBlockInput) (SpacePageResult, error) {
	if !storage.ValidSpaceID(input.PageID) {
		return SpacePageResult{}, errors.New("invalid page ID")
	}
	if !storage.ValidSpaceID(input.Block.ID) {
		return SpacePageResult{}, errors.New("invalid block ID")
	}
	if input.BeforeBlockID != "" && !storage.ValidSpaceID(input.BeforeBlockID) {
		return SpacePageResult{}, errors.New("invalid beforeBlockId")
	}
	var page storage.SpacePage
	err := s.read(ctx, storage.PageWriteScope, http.MethodPut, "/pages/"+input.PageID+"/blocks/"+input.Block.ID, nil, struct {
		Block            storage.PageBlock `json:"block"`
		BeforeBlockID    string            `json:"beforeBlockId,omitempty"`
		ExpectedRevision *int64            `json:"expectedRevision,omitempty"`
	}{
		Block:            input.Block,
		BeforeBlockID:    input.BeforeBlockID,
		ExpectedRevision: input.ExpectedRevision,
	}, &page)
	if err != nil {
		return SpacePageResult{}, err
	}
	return SpacePageResult{SpacePage: page, Path: "/p/" + page.ID + "/"}, nil
}

func (s *Service) deletePageBlock(ctx context.Context, input DeletePageBlockInput) (SpacePageResult, error) {
	if !storage.ValidSpaceID(input.PageID) {
		return SpacePageResult{}, errors.New("invalid page ID")
	}
	if !storage.ValidSpaceID(input.BlockID) {
		return SpacePageResult{}, errors.New("invalid block ID")
	}
	q := url.Values{}
	if input.ExpectedRevision != nil {
		if *input.ExpectedRevision < 0 {
			return SpacePageResult{}, errors.New("invalid expectedRevision")
		}
		q.Set("expectedRevision", strconv.FormatInt(*input.ExpectedRevision, 10))
	}
	var page storage.SpacePage
	err := s.read(ctx, storage.PageWriteScope, http.MethodDelete, "/pages/"+input.PageID+"/blocks/"+input.BlockID, q, nil, &page)
	if err != nil {
		return SpacePageResult{}, err
	}
	return SpacePageResult{SpacePage: page, Path: "/p/" + page.ID + "/"}, nil
}

func (s *Service) reorderPageBlocks(ctx context.Context, input ReorderPageBlocksInput) (SpacePageResult, error) {
	if !storage.ValidSpaceID(input.PageID) {
		return SpacePageResult{}, errors.New("invalid page ID")
	}
	var page storage.SpacePage
	err := s.read(ctx, storage.PageWriteScope, http.MethodPost, "/pages/"+input.PageID+"/blocks/reorder", nil, struct {
		BlockIDs         []string `json:"blockIds"`
		ExpectedRevision *int64   `json:"expectedRevision,omitempty"`
	}{
		BlockIDs:         input.BlockIDs,
		ExpectedRevision: input.ExpectedRevision,
	}, &page)
	if err != nil {
		return SpacePageResult{}, err
	}
	return SpacePageResult{SpacePage: page, Path: "/p/" + page.ID + "/"}, nil
}
