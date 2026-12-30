package main

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf16"
	"universe-api/internal/vaultenvelope"
)

const maxVaultBlob = vaultenvelope.MaxBlob

type vaultDoc = vaultenvelope.Document

func validCardIconName(icon string) bool {
	if len(icon) == 0 || len(icon) > 64 {
		return false
	}
	prevDash := false
	for i := 0; i < len(icon); i++ {
		c := icon[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
		if isAlphaNum {
			prevDash = false
			continue
		}
		if c == '-' && i > 0 && i < len(icon)-1 && !prevDash {
			prevDash = true
			continue
		}
		return false
	}
	return true
}

func validCardColor(color string) bool {
	switch color {
	case "", "blue", "teal", "green", "yellow", "orange", "red", "purple", "lightblue", "plain":
		return true
	default:
		return false
	}
}

func normalizeVaultAppearance(appearance *vaultenvelope.Appearance, kind string) bool {
	if appearance == nil {
		return true
	}
	appearance.Name = strings.TrimSpace(appearance.Name)
	if len(utf16.Encode([]rune(appearance.Name))) > 64 || strings.ContainsFunc(appearance.Name, unicode.IsControl) {
		return false
	}
	appearance.Icon = strings.TrimSpace(appearance.Icon)
	if kind != "markdown" && appearance.Icon == "lock" {
		appearance.Icon = ""
	}
	if appearance.Icon != "" && !validCardIconName(appearance.Icon) {
		return false
	}
	appearance.Color = strings.TrimSpace(appearance.Color)
	return validCardColor(appearance.Color)
}

func readVaultAppearance(w http.ResponseWriter, r *http.Request, kind string) (vaultenvelope.Appearance, bool) {
	var appearance vaultenvelope.Appearance
	if decodeBody(w, r, 1024, &appearance, false) != nil || !normalizeVaultAppearance(&appearance, kind) {
		apiStatus(w, http.StatusBadRequest)
		return appearance, false
	}
	return appearance, true
}

// GET ?since=N returns only a confirmation when the encrypted copy is current.
// Older clients omit since and always receive a complete document.
func cachedVaultRevision(r *http.Request) int64 {
	rev, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if err != nil || rev <= 0 {
		return 0
	}
	return rev
}

func vaultUnchanged(w http.ResponseWriter, rev int64) {
	writeJSON(w, map[string]any{"rev": rev, "unchanged": true})
}

func readDeleteRevision(w http.ResponseWriter, r *http.Request) (int64, bool) {
	var in struct {
		Rev int64 `json:"rev"`
	}
	if decodeBody(w, r, 1024, &in, false) != nil || in.Rev <= 0 || in.Rev == math.MaxInt64 {
		apiStatus(w, http.StatusBadRequest)
		return 0, false
	}
	return in.Rev, true
}
