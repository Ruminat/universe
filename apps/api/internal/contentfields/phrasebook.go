package contentfields

import (
	"strings"
	"unicode/utf8"
)

func ValidText(s string) bool {
	return utf8.ValidString(s) && strings.TrimSpace(s) != "" && !strings.ContainsRune(s, 0)
}

type PhrasebookLanguage struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Tag       string `json:"tag"`
	Direction string `json:"direction" jsonschema:"ltr or rtl"`
}
type PhrasebookCategory struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}
type PhrasebookFields struct {
	BaseLanguageTag *string               `json:"baseLanguageTag,omitempty"`
	Languages       *[]PhrasebookLanguage `json:"languages,omitempty"`
	Categories      *[]PhrasebookCategory `json:"categories,omitempty"`
}
type PhraseVariant struct {
	ID            string `json:"id"`
	LanguageID    string `json:"languageId"`
	Text          string `json:"text"`
	Pronunciation string `json:"pronunciation"`
	Register      string `json:"register,omitempty"`
	UsageNote     string `json:"usageNote,omitempty"`
}
type PhraseFields struct {
	Meaning    string          `json:"meaning"`
	CategoryID string          `json:"categoryId"`
	Context    string          `json:"context,omitempty"`
	Variants   []PhraseVariant `json:"variants"`
}
type PhraseChange struct {
	Phrase            *PhraseFields `json:"phrase,omitempty"`
	Create            bool          `json:"create,omitempty"`
	Remove            bool          `json:"remove,omitempty"`
	BeforeID          string        `json:"beforeId,omitempty"`
	MoveToEnd         bool          `json:"moveToEnd,omitempty"`
	RemovedVariantIDs []string      `json:"removedVariantIds,omitempty"`
}
