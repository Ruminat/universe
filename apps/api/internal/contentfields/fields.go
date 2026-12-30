// Package contentfields defines the editable Universe content shared by HTTP and MCP.
package contentfields

type DocumentManifest struct {
	Path     string `json:"path"`
	Size     *int64 `json:"size"`
	Modified string `json:"modified"`
}

type DocumentMetadata[Date any] struct {
	Title  *string `json:"title,omitempty"`
	Gist   *string `json:"gist,omitempty"`
	Date   Date    `json:"date,omitempty"`
	Series *string `json:"series,omitempty"`
}

type DocumentLink struct {
	Path string `json:"path"`
	URL  string `json:"url"`
}

type DocumentSignature struct {
	LegacyKey    string       `json:"legacyKey"`
	CanonicalKey string       `json:"canonicalKey"`
	Link         DocumentLink `json:"link"`
}

type DocumentEdit[Date any] struct {
	Manifest   *DocumentManifest       `json:"manifest,omitempty"`
	Metadata   *DocumentMetadata[Date] `json:"metadata,omitempty"`
	Link       *DocumentLink           `json:"link,omitempty"`
	Signatures *[]DocumentSignature    `json:"signatures,omitempty"`
}

type TripEdit[Date any] struct {
	Title   *string `json:"title,omitempty"`
	From    *string `json:"from,omitempty"`
	To      Date    `json:"to,omitempty"`
	Summary *string `json:"summary,omitempty"`
	Drive   *string `json:"drive,omitempty"`
	Color   *string `json:"color,omitempty"`
	Icon    *string `json:"icon,omitempty"`
}

type TripItem struct {
	Documents []LabeledURL `json:"documents,omitempty"`
	Kind      string       `json:"kind"`
	Date      string       `json:"date,omitempty"`
	From      string       `json:"from,omitempty"`
	To        string       `json:"to,omitempty"`
	Dep       string       `json:"dep,omitempty"`
	Arr       string       `json:"arr,omitempty"`
	ArrDate   string       `json:"arrDate,omitempty"`
	FromMap   string       `json:"fromMap,omitempty"`
	ToMap     string       `json:"toMap,omitempty"`
	Carrier   string       `json:"carrier,omitempty"`
	Number    string       `json:"number,omitempty"`
	Name      string       `json:"name,omitempty"`
	City      string       `json:"city,omitempty"`
	Time      string       `json:"time,omitempty"`
	Title     string       `json:"title,omitempty"`
	Note      string       `json:"note,omitempty"`
	Map       string       `json:"map,omitempty"`
}

type TripItemEdit[Item any] struct {
	TripID string `json:"tripId"`
	Item   Item   `json:"item"`
}

type LabelValue struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type LabeledURL struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

type BillingEdit struct {
	Summary *string       `json:"summary,omitempty"`
	Note    *string       `json:"note,omitempty"`
	Source  *string       `json:"source,omitempty"`
	Fields  *[]LabelValue `json:"fields,omitempty"`
	OneLine *string       `json:"oneLine,omitempty"`
	Local   *string       `json:"local,omitempty"`
}

type CatalogEntry struct {
	ID      string       `json:"id"`
	Title   string       `json:"title"`
	Summary string       `json:"summary,omitempty"`
	Specs   []LabelValue `json:"specs,omitempty"`
	Note    string       `json:"note,omitempty"`
	Source  *LabeledURL  `json:"source,omitempty"`
}

type CatalogEdit struct {
	Title   *string         `json:"title,omitempty"`
	Entries *[]CatalogEntry `json:"entries,omitempty"`
}

type NamingRule struct {
	Title    string   `json:"title"`
	Text     string   `json:"text"`
	Examples []string `json:"ex,omitempty"`
}

type NamingExample struct {
	Bad  string `json:"bad"`
	Good string `json:"good"`
}

type NamingEdit struct {
	Rules    *[]NamingRule    `json:"rules,omitempty"`
	Examples *[]NamingExample `json:"examples,omitempty"`
}

type CompassPosition struct {
	Economic int `json:"economic"`
	Social   int `json:"social"`
}

type PoliticalPosition struct {
	Topic    string `json:"topic"`
	Position string `json:"position"`
}

type PoliticsSection struct {
	ID      string              `json:"id"`
	Title   string              `json:"title"`
	Summary string              `json:"summary"`
	Color   string              `json:"color"`
	Items   []PoliticalPosition `json:"items"`
}

type PoliticsEdit struct {
	Label     *string            `json:"label,omitempty"`
	Summary   *string            `json:"summary,omitempty"`
	Principle *string            `json:"principle,omitempty"`
	Compass   *CompassPosition   `json:"compass,omitempty"`
	Updated   *string            `json:"updated,omitempty"`
	Sections  *[]PoliticsSection `json:"sections,omitempty"`
}

type MedicalRecord struct {
	Date     string `json:"date"`
	Topic    string `json:"topic"`
	Title    string `json:"title"`
	Text     string `json:"text"`
	Place    string `json:"place,omitempty"`
	Document string `json:"document,omitempty"`
	Followup string `json:"followup,omitempty"`
	Approx   bool   `json:"approx,omitempty"`
}

type MedicalAttachment struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	Date string `json:"date,omitempty"`
}
