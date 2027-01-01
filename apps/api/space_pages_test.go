package main

import (
	"encoding/json"
	"net/http"
	"testing"
	"universe-api/internal/storage"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func callSpaceTool[T any](t *testing.T, client *mcp.ClientSession, name string, args any) T {
	t.Helper()
	res, err := client.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("%s transport error: %v", name, err)
	}
	if res.IsError {
		t.Fatalf("%s returned tool error: %+v", name, res.Content)
	}
	raw, err := json.Marshal(res.StructuredContent)
	if err != nil {
		t.Fatalf("%s marshal structured content: %v", name, err)
	}
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("%s unmarshal %s: %v", name, raw, err)
	}
	return out
}

func TestSpaceSectionsAndPagesThroughMCPAndAPI(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const newSession = "synthetic-new-space-session"
	testAccount(t, f, newSession)

	// A new space starts with empty navigation and no legacy flags.
	summary := readResult[struct {
		Version         string                  `json:"version"`
		Navigation      storage.SpaceNavigation `json:"navigation"`
		HasFlashcards   bool                    `json:"hasFlashcards"`
		HasPrivateCards bool                    `json:"hasPrivateCards"`
		Kinds           map[string]any          `json:"kinds"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", newSession, "", ""), http.StatusOK)
	if len(summary.Navigation.Sections) != 0 || len(summary.Navigation.Pages) != 0 {
		t.Fatalf("new space navigation should be empty, got %+v", summary.Navigation)
	}
	if summary.HasFlashcards || summary.HasPrivateCards || len(summary.Kinds) != 0 {
		t.Fatalf("new space should have no legacy content, got %+v", summary)
	}

	_, issue := flashcardClients(t, f)
	agent := issue(newSession, "space-pages-grant", storage.PageReadScope, storage.PageWriteScope)

	// Agent creates a section with a Cyrillic title (auto-slug).
	section := callSpaceTool[storage.SpaceSection](t, agent, "upsert_space_section", map[string]any{
		"title": "Кулинария",
	})
	if section.ID != "kulinariya" || section.Title != "Кулинария" || section.Revision != 1 {
		t.Fatalf("unexpected section: %+v", section)
	}

	// Agent creates pages named Cooking, General, Medicine, and a custom Russian page.
	cooking := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "upsert_space_page", map[string]any{
		"sectionId":   "kulinariya",
		"title":       "Cooking",
		"description": "Рецепты",
		"icon":        "cooking-pot",
		"content":     "# Паста\n\n- Вода\n- Соль",
	})
	if cooking.ID != "cooking" || cooking.Path != "/p/cooking/" || cooking.SectionID != "kulinariya" || cooking.Icon != "cooking-pot" {
		t.Fatalf("unexpected cooking page: %+v", cooking)
	}

	for _, tc := range []struct {
		title  string
		wantID string
	}{
		{"General", "general"},
		{"Medicine", "medicine"},
		{"Мои заметки", "moi-zametki"},
	} {
		created := callSpaceTool[struct {
			storage.SpacePage
			Path string `json:"path"`
		}](t, agent, "upsert_space_page", map[string]any{
			"title":   tc.title,
			"content": "Содержимое " + tc.title,
		})
		if created.ID != tc.wantID || created.Title != tc.title || created.Path != "/p/"+tc.wantID+"/" {
			t.Fatalf("got page %+v, want id %q", created, tc.wantID)
		}
	}

	// Updating an existing page via upsert increments revision and preserves section and icon.
	updated := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "upsert_space_page", map[string]any{
		"id":      "cooking",
		"title":   "Cooking",
		"content": "# Обновлённая паста",
	})
	if updated.Revision != 2 || updated.SectionID != "kulinariya" || updated.Icon != "cooking-pot" || updated.Content != "# Обновлённая паста" {
		t.Fatalf("unexpected updated page: %+v", updated)
	}

	// Agent can list and read back sections and pages.
	listedSections := callSpaceTool[struct {
		Sections []storage.SpaceSection `json:"sections"`
	}](t, agent, "list_space_sections", map[string]any{})
	if len(listedSections.Sections) != 1 || listedSections.Sections[0].ID != "kulinariya" {
		t.Fatalf("unexpected listed sections: %+v", listedSections)
	}
	listedPages := callSpaceTool[struct {
		Pages []storage.SpacePageSummary `json:"pages"`
	}](t, agent, "list_space_pages", map[string]any{"sectionId": "kulinariya"})
	if len(listedPages.Pages) != 1 || listedPages.Pages[0].ID != "cooking" || listedPages.Pages[0].Icon != "cooking-pot" {
		t.Fatalf("unexpected listed pages: %+v", listedPages)
	}
	gotPage := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "get_space_page", map[string]any{"id": "cooking"})
	if gotPage.Content != "# Обновлённая паста" || gotPage.Icon != "cooking-pot" || gotPage.Path != "/p/cooking/" {
		t.Fatalf("unexpected get_space_page: %+v", gotPage)
	}

	// User reads updated content-summary and sees the new version + sections + pages.
	after := readResult[struct {
		Version    string                  `json:"version"`
		Unchanged  bool                    `json:"unchanged"`
		Navigation storage.SpaceNavigation `json:"navigation"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary?since="+summary.Version, newSession, "", ""), http.StatusOK)
	if after.Unchanged || after.Version == summary.Version {
		t.Fatalf("expected changed summary version, got %+v", after)
	}
	if len(after.Navigation.Sections) != 1 || len(after.Navigation.Pages) != 4 {
		t.Fatalf("expected 1 section and 4 pages, got %+v", after.Navigation)
	}
	if after.Navigation.Pages[0].ID != "cooking" || after.Navigation.Pages[0].Icon != "cooking-pot" {
		t.Fatalf("expected cooking icon in content-summary, got %+v", after.Navigation.Pages[0])
	}

	// Subsequent summary with matching version returns unchanged: true.
	same := readResult[struct {
		Unchanged bool `json:"unchanged"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary?since="+after.Version, newSession, "", ""), http.StatusOK)
	if !same.Unchanged {
		t.Fatal("expected unchanged summary when since matches")
	}

	// User reads the page directly via /api/v1/pages/cooking.
	readBack := readResult[storage.SpacePage](t,
		requestAPI(f.mux, "GET", "/api/v1/pages/cooking", newSession, "", ""),
		http.StatusOK)
	if readBack.Content != "# Обновлённая паста" || readBack.Icon != "cooking-pot" {
		t.Fatalf("unexpected read-back page: %+v", readBack)
	}

	// Another user's space cannot see these sections or pages.
	other := readResult[struct {
		Navigation storage.SpaceNavigation `json:"navigation"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", testAPISessionToken, "", ""), http.StatusOK)
	if len(other.Navigation.Sections) != 0 || len(other.Navigation.Pages) != 0 {
		t.Fatalf("other user should not see new user's pages: %+v", other.Navigation)
	}
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/pages/cooking", testAPISessionToken, "", ""), http.StatusNotFound)

	// Deleting a section keeps its pages as ungrouped.
	callSpaceTool[map[string]bool](t, agent, "delete_space_section", map[string]any{"id": "kulinariya"})
	orphan := readResult[storage.SpacePage](t,
		requestAPI(f.mux, "GET", "/api/v1/pages/cooking", newSession, "", ""),
		http.StatusOK)
	if orphan.SectionID != "" {
		t.Fatalf("expected ungrouped page after section deletion, got sectionId=%q", orphan.SectionID)
	}
}

func TestSpacePageIconsThroughMCPAndAPI(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "synthetic-space-icons-session"
	testAccount(t, f, session)

	_, issue := flashcardClients(t, f)
	agent := issue(session, "space-icons-grant", storage.PageReadScope, storage.PageWriteScope)

	created := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "upsert_space_page", map[string]any{
		"id":      "recipes",
		"title":   "Рецепты",
		"icon":    "cooking-pot",
		"content": "Паста",
	})
	if created.Icon != "cooking-pot" {
		t.Fatalf("expected cooking-pot icon, got %+v", created)
	}

	beforeReset := readResult[struct {
		Version    string                  `json:"version"`
		Navigation storage.SpaceNavigation `json:"navigation"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary", session, "", ""), http.StatusOK)
	if len(beforeReset.Navigation.Pages) != 1 || beforeReset.Navigation.Pages[0].Icon != "cooking-pot" {
		t.Fatalf("expected cooking-pot in content-summary, got %+v", beforeReset.Navigation)
	}

	// Block updates preserve page icon.
	withBlock := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "upsert_page_block", map[string]any{
		"pageId": "recipes",
		"block": map[string]any{
			"id":       "tips",
			"type":     "markdown",
			"title":    "Советы",
			"markdown": "Солить кипящую воду",
		},
	})
	if withBlock.Icon != "cooking-pot" {
		t.Fatalf("expected block upsert to preserve page icon, got %+v", withBlock)
	}

	// Invalid page icon is rejected with 400 Bad Request.
	expectStatus(t, requestAPI(f.mux, "PUT", "/api/v1/pages/recipes", session, "",
		`{"title":"Рецепты","icon":"Bad Icon!"}`), http.StatusBadRequest)

	// Empty icon resets it to default and bumps navigation version.
	reset := callSpaceTool[struct {
		storage.SpacePage
		Path string `json:"path"`
	}](t, agent, "upsert_space_page", map[string]any{
		"id":    "recipes",
		"title": "Рецепты",
		"icon":  "   ",
	})
	if reset.Icon != "" {
		t.Fatalf("expected empty icon after reset, got %+v", reset)
	}
	afterReset := readResult[struct {
		Version    string                  `json:"version"`
		Unchanged  bool                    `json:"unchanged"`
		Navigation storage.SpaceNavigation `json:"navigation"`
	}](t, requestAPI(f.mux, "GET", "/api/v1/content-summary?since="+beforeReset.Version, session, "", ""), http.StatusOK)
	if afterReset.Unchanged || afterReset.Navigation.Pages[0].Icon != "" {
		t.Fatalf("expected changed summary and cleared icon after reset, got %+v", afterReset)
	}
}

func TestSpacePageUpsertReportsCreated(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	const session = "synthetic-space-created-session"
	testAccount(t, f, session)

	created := readResult[struct {
		ID      string `json:"id"`
		Created bool   `json:"created"`
	}](t, requestAPI(f.mux, "PUT", "/api/v1/pages/created-flag", session, "",
		`{"title":"Новая"}`), http.StatusOK)
	if created.ID != "created-flag" || !created.Created {
		t.Fatalf("expected created page, got %+v", created)
	}

	updated := readResult[struct {
		ID      string `json:"id"`
		Created bool   `json:"created"`
	}](t, requestAPI(f.mux, "PUT", "/api/v1/pages/created-flag", session, "",
		`{"title":"Обновлённая"}`), http.StatusOK)
	if updated.ID != "created-flag" || updated.Created {
		t.Fatalf("expected updated page, got %+v", updated)
	}
}
