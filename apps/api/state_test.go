package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"universe-api/internal/statekey"
)

func patchState(s *store, body string) int {
	w := httptest.NewRecorder()
	s.handle(w, httptest.NewRequest(http.MethodPatch, "/api/state", strings.NewReader(body)))
	return w.Code
}

func TestPatchMergesAndPersists(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "state.json")
	s, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	if code := patchState(s, `{"a":true}`); code != http.StatusOK {
		t.Fatalf("код %d", code)
	}
	if code := patchState(s, `{"b":false}`); code != http.StatusOK {
		t.Fatalf("код %d", code)
	}
	again, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	if !again.state["a"] || again.state["b"] || len(again.state) != 2 {
		t.Fatalf("на диске %v", again.state)
	}
}

// Файл не записался — в памяти не должно остаться изменения, которого нет на диске
func TestPatchFailedSaveKeepsState(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	s, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	patchState(s, `{"a":true}`)

	if err := os.Mkdir(path+".tmp", 0o755); err != nil { // запись во временный файл упадёт
		t.Fatal(err)
	}
	if code := patchState(s, `{"a":false,"b":true}`); code != http.StatusInternalServerError {
		t.Fatalf("код %d, ожидался 500", code)
	}
	if !s.state["a"] || len(s.state) != 1 {
		t.Fatalf("в памяти %v", s.state)
	}
}

func TestPatchKeyLimitIsAllOrNothing(t *testing.T) {
	t.Parallel()
	s, err := load(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxKeys-1; i++ {
		s.state[strings.Repeat("k", 1)+string(rune('a'+i%26))+strings.Repeat("x", i/26)] = true
	}
	n := len(s.state)
	if code := patchState(s, `{"new1":true,"new2":true}`); code != http.StatusRequestEntityTooLarge {
		t.Fatalf("код %d", code)
	}
	if len(s.state) != n {
		t.Fatalf("ключей %d, было %d", len(s.state), n)
	}
}

func TestValidStateKey(t *testing.T) {
	t.Parallel()
	cases := []struct {
		key  string
		want bool
	}{
		{"a", true},
		{"files.Armenian Card", true},
		{"мед.беларт", true},
		{"secrets.group.550e8400-e29b-41d4-a716-446655440000", true},
		{"", false},
		{"a/b", false},
		{"</script>", false},
		{"a\nb", false},
		{"a\u00a0b", false}, // NBSP
		{strings.Repeat("x", maxKey), true},
		{strings.Repeat("x", maxKey+1), false},
	}
	for _, c := range cases {
		if got := statekey.Valid(c.key); got != c.want {
			t.Fatalf("validStateKey(%q)=%v, want %v", c.key, got, c.want)
		}
	}
}

func TestPatchRejectsUnsafeKeys(t *testing.T) {
	t.Parallel()
	s, err := load(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if code := patchState(s, `{"</script><script>alert(1)":true}`); code != http.StatusBadRequest {
		t.Fatalf("XSS-ключ: код %d", code)
	}
	if code := patchState(s, `{"a/b":true}`); code != http.StatusBadRequest {
		t.Fatalf("ключ со слэшем: код %d", code)
	}
	if code := patchState(s, `{"":true}`); code != http.StatusBadRequest {
		t.Fatalf("пустой ключ: код %d", code)
	}
	if code := patchState(s, `{"`+strings.Repeat("x", maxKey+1)+`":true}`); code != http.StatusBadRequest {
		t.Fatalf("слишком длинный ключ: код %d", code)
	}
	if code := patchState(s, `{"files.Armenian Card":true,"secrets.group.550e8400-e29b-41d4-a716-446655440000":false,"мед.беларт":true}`); code != http.StatusOK {
		t.Fatalf("легальные ключи: код %d", code)
	}
	if len(s.state) != 3 || !s.state["files.Armenian Card"] || !s.state["мед.беларт"] {
		t.Fatalf("состояние %v", s.state)
	}
}

func TestLoadDropsUnsafeKeys(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "state.json")
	if err := os.WriteFile(path, []byte(`{"ok":true,"</script>":false}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(s.state) != 1 || !s.state["ok"] {
		t.Fatalf("после load %v", s.state)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var onDisk map[string]bool
	if err := json.Unmarshal(raw, &onDisk); err != nil {
		t.Fatal(err)
	}
	if len(onDisk) != 1 || !onDisk["ok"] {
		t.Fatalf("на диске остался мусор: %v", onDisk)
	}
}

func TestWriteJSONEscapesHTML(t *testing.T) {
	t.Parallel()
	w := httptest.NewRecorder()
	writeJSON(w, map[string]bool{"</script>": true})
	body := w.Body.String()
	if strings.Contains(body, "</script>") || !strings.Contains(body, `\u003c`) {
		t.Fatalf("HTML не экранирован: %s", body)
	}
	var got map[string]bool
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || !got["</script>"] {
		t.Fatalf("обратный разбор: %v %v", got, err)
	}
}
