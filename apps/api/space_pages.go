package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"universe-api/internal/storage"
)

const maxSpacePageBodyBytes = 240 * 1024

func (a *universeAPI) auditSpaceWrite(w http.ResponseWriter, r *http.Request) bool {
	p := principal(r)
	if p.agent.ID == "" {
		return true
	}
	if err := a.db.AuditAgent(r.Context(), p.userID, p.agent.ID, storage.PageWriteScope); err != nil {
		apiError(w, err)
		return false
	}
	return true
}

func (a *universeAPI) listSpaceSections(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "page") {
		return
	}
	sections, err := a.db.ListSpaceSections(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Sections []storage.SpaceSection `json:"sections"`
	}{Sections: sections})
}

func (a *universeAPI) upsertSpaceSection(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	var input storage.SpaceSectionInput
	if err := decodeBody(w, r, 16*1024, &input, true); err != nil {
		apiError(w, err)
		return
	}
	if pathID := r.PathValue("id"); pathID != "" {
		input.ID = pathID
	}
	section, err := a.db.UpsertSpaceSection(r.Context(), principal(r).userID, input)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, section)
}

func (a *universeAPI) deleteSpaceSection(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	err := a.db.DeleteSpaceSection(r.Context(), principal(r).userID, r.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]bool{"deleted": true})
}

func (a *universeAPI) listSpacePages(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "page") {
		return
	}
	pages, err := a.db.ListSpacePages(r.Context(), principal(r).userID, r.URL.Query().Get("sectionId"))
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Pages []storage.SpacePageSummary `json:"pages"`
	}{Pages: pages})
}

func (a *universeAPI) getSpacePage(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "page") {
		return
	}
	page, err := a.db.GetSpacePage(r.Context(), principal(r).userID, r.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) upsertSpacePage(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	var input storage.SpacePageInput
	if err := decodeBody(w, r, maxSpacePageBodyBytes, &input, true); err != nil {
		apiError(w, err)
		return
	}
	if pathID := r.PathValue("id"); pathID != "" {
		input.ID = pathID
	}
	page, created, err := a.db.UpsertSpacePage(r.Context(), principal(r).userID, input)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		storage.SpacePage
		Created bool `json:"created"`
	}{page, created})
}

func (a *universeAPI) deleteSpacePage(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	err := a.db.DeleteSpacePage(r.Context(), principal(r).userID, r.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]bool{"deleted": true})
}

func (a *universeAPI) listWidgets(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "read", "page") {
		return
	}
	widgets, err := a.db.ListWidgets(r.Context(), principal(r).userID)
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, struct {
		Widgets []storage.WidgetDescriptor `json:"widgets"`
	}{Widgets: widgets})
}

func (a *universeAPI) upsertSpacePageBlock(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	var input struct {
		Block            storage.PageBlock `json:"block"`
		BeforeBlockID    string            `json:"beforeBlockId,omitempty"`
		ExpectedRevision *int64            `json:"expectedRevision,omitempty"`
	}
	if err := decodeBody(w, r, maxSpacePageBodyBytes, &input, true); err != nil {
		apiError(w, err)
		return
	}
	blockID := r.PathValue("blockId")
	if input.Block.ID != "" && input.Block.ID != blockID {
		apiError(w, storage.ErrInvalid)
		return
	}
	input.Block.ID = blockID
	page, err := a.db.UpsertSpacePageBlock(r.Context(), principal(r).userID, r.PathValue("id"),
		input.ExpectedRevision, input.Block, input.BeforeBlockID)
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) deleteSpacePageBlock(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	var expectedRev *int64
	if raw := r.URL.Query().Get("expectedRevision"); raw != "" {
		rev, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || rev < 0 {
			apiError(w, storage.ErrInvalid)
			return
		}
		expectedRev = &rev
	}
	page, err := a.db.DeleteSpacePageBlock(r.Context(), principal(r).userID, r.PathValue("id"),
		expectedRev, r.PathValue("blockId"))
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) reorderSpacePageBlocks(w http.ResponseWriter, r *http.Request) {
	if !a.authorize(w, r, "write", "page") || !a.auditSpaceWrite(w, r) {
		return
	}
	var input struct {
		BlockIDs         []string `json:"blockIds"`
		ExpectedRevision *int64   `json:"expectedRevision,omitempty"`
	}
	if err := decodeBody(w, r, 16*1024, &input, true); err != nil {
		apiError(w, err)
		return
	}
	page, err := a.db.ReorderSpacePageBlocks(r.Context(), principal(r).userID, r.PathValue("id"),
		input.ExpectedRevision, input.BlockIDs)
	if errors.Is(err, sql.ErrNoRows) {
		apiStatus(w, http.StatusNotFound)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}
