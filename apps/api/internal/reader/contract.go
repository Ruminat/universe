// Package reader defines the wire contract shared by Universe and the MCP adapter.
package reader

type Page struct {
	Limit  int    `json:"limit,omitempty" jsonschema:"Requested page size. Omit or use zero for 5. Larger requests return at most 10 results and a continuation when available."`
	Cursor string `json:"cursor,omitempty" jsonschema:"Pass the previous nextCursor unchanged with the same filters, even after an empty page."`
}
type List struct {
	Page
	SectionID    string `json:"sectionId,omitempty" jsonschema:"ID from list_sections. Select either a section, or a parentRef and collectionId together."`
	ParentRef    string `json:"parentRef,omitempty" jsonschema:"Opaque parent ref from Universe. Supply with collectionId to browse nested records."`
	CollectionID string `json:"collectionId,omitempty" jsonschema:"Collection ID returned by get_content for this parent."`
}
type Get struct {
	Ref string `json:"ref" jsonschema:"Opaque account-bound ref from a card, relation or search hit."`
}
type Search struct {
	Page
	Query     string `json:"query" jsonschema:"Literal case-insensitive text to find in public-facing fields, up to 200 UTF-8 bytes."`
	SectionID string `json:"sectionId,omitempty" jsonschema:"Limit search to this section from list_sections. Omit both filters for global search."`
	WithinRef string `json:"withinRef,omitempty" jsonschema:"Search this entity and its descendants, including itinerary items for a trip. May be combined with its sectionId."`
}
type Section struct {
	ID          string   `json:"id" jsonschema:"Stable section ID used by list_content and search_content."`
	Title       string   `json:"title" jsonschema:"Section name."`
	Description string   `json:"description" jsonschema:"Content available to browse here."`
	Types       []string `json:"types" jsonschema:"Enabled source record types, including nested itinerary records."`
}
type Sections struct {
	Items      []Section `json:"items" jsonschema:"Available sections, including sections without records."`
	NextCursor string    `json:"nextCursor,omitempty" jsonschema:"Continue listing with this cursor when present."`
}
type Card struct {
	Ref   string   `json:"ref" jsonschema:"Use this opaque identifier with get_content."`
	Type  string   `json:"type" jsonschema:"Entity type or nested collection type."`
	Title string   `json:"title" jsonschema:"Short display title."`
	Path  []string `json:"path" jsonschema:"Display path from the section to this entity."`
}
type Cards struct {
	Items      []Card `json:"items" jsonschema:"Summary cards in stable display order."`
	NextCursor string `json:"nextCursor,omitempty" jsonschema:"Continuation for the same listing."`
}
type Collection struct {
	ID    string `json:"id" jsonschema:"Use as collectionId with this entity's ref."`
	Title string `json:"title" jsonschema:"Collection name. Text parts are in reading order."`
}
type Relation struct {
	Type  string `json:"type" jsonschema:"Meaning of the explicit relationship, such as attachment, topic or canonicalDocument."`
	Label string `json:"label" jsonschema:"Display label for this related entity or external link."`
	Ref   string `json:"ref,omitempty" jsonschema:"Target in the connected account, when resolved."`
	URL   string `json:"url,omitempty" jsonschema:"External HTTP(S) address recorded on this entity."`
}
type Entity struct {
	Card
	Parent      *Card          `json:"parent,omitempty" jsonschema:"Parent entity, when present."`
	Fields      map[string]any `json:"fields" jsonschema:"Named scalar source values. Dotted names identify nested object fields. Long text is available in its named text-parts collection."`
	Collections []Collection   `json:"collections" jsonschema:"Browse each collection separately with list_content."`
	Relations   []Relation     `json:"relations" jsonschema:"Typed links to related content and labeled external URLs."`
}
type Hit struct {
	Card
	Snippet string `json:"snippet" jsonschema:"Plain-text excerpt around the match."`
}
type Hits struct {
	Items      []Hit  `json:"items" jsonschema:"Matching entities with paths and refs for their full content."`
	NextCursor string `json:"nextCursor,omitempty" jsonschema:"Continue with the same query even when this scan window found zero matches."`
}
