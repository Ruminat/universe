package main

import (
	"strings"
	"testing"
)

func TestLoginEmail(t *testing.T) {
	t.Parallel()
	html, err := renderLoginEmail("012345")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"012345", "10 минут", "#cf9f86"} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %q", want)
		}
	}
	for _, unwanted := range []string{"<script", "onclick=", "<a ", "CopyURL", "Скопировать"} {
		if strings.Contains(html, unwanted) {
			t.Errorf("unexpected %q", unwanted)
		}
	}
	escaped, err := renderLoginEmail("<script>alert(1)</script>")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(escaped, "<script>") {
		t.Fatal("email template failed to escape data")
	}
}
