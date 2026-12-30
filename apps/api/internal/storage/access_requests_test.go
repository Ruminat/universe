package storage

import (
	"errors"
	"testing"
	"time"
)

func TestAccessRequestsStorageLifecycle(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := schemaDB(t, UniverseSchema)
	u := NewUniverse(db)
	base := time.Unix(1_700_000_000, 0).UTC()

	// Owner and active users are ignored when recording an access request.
	const ownerEmail = "owner@example.test"
	if _, err := db.ExecContext(ctx, `UPDATE users SET email = ? WHERE legacy_owner = 1`, ownerEmail); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO users(id, email, login_allowed) VALUES ('00000000000000000000000000000001', 'active@example.test', 1)`); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, ownerEmail, "google", base); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, "active@example.test", "email", base); err != nil {
		t.Fatal(err)
	}
	page, err := u.ListAccessRequests(ctx, "", 10, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 0 || len(page.Items) != 0 || page.HasMore {
		t.Fatalf("owner created an access request: %+v", page)
	}

	// Invalid provider or pagination parameters are rejected.
	if err := u.RecordAccessRequest(ctx, "a@example.test", "invalid", base); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for bad provider, got %v", err)
	}
	if _, err := u.ListAccessRequests(ctx, "", 0, 0, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for limit=0, got %v", err)
	}
	if _, err := u.ListAccessRequests(ctx, "", 51, 0, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for limit=51, got %v", err)
	}
	if _, err := u.ListAccessRequests(ctx, "", 10, -1, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for offset=-1, got %v", err)
	}

	// Upsert updates requested_at and provider.
	if err := u.RecordAccessRequest(ctx, "alice@example.test", "email", base); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, "alice@example.test", "google", base.Add(10*time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, "bob_100%@example.test", "email", base.Add(20*time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, "carol@example.test", "google", base.Add(20*time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := u.RecordAccessRequest(ctx, "admin@example.test", "google", base.Add(30*time.Second)); err != nil {
		t.Fatal(err)
	}

	// Exclude admin in SQL so total and pagination remain exact.
	page1, err := u.ListAccessRequests(ctx, "", 2, 0, []string{"ADMIN@example.test"})
	if err != nil {
		t.Fatal(err)
	}
	if page1.Total != 3 || !page1.HasMore || len(page1.Items) != 2 {
		t.Fatalf("unexpected page1: %+v", page1)
	}
	if page1.Items[0].Email != "bob_100%@example.test" || page1.Items[1].Email != "carol@example.test" {
		t.Fatalf("unexpected page1 ordering: %+v", page1.Items)
	}

	page2, err := u.ListAccessRequests(ctx, "", 2, 2, []string{"admin@example.test"})
	if err != nil {
		t.Fatal(err)
	}
	if page2.Total != 3 || page2.HasMore || len(page2.Items) != 1 || page2.Items[0].Email != "alice@example.test" || page2.Items[0].Provider != "google" {
		t.Fatalf("unexpected page2: %+v", page2)
	}

	// Search escapes %, _ and \ so they match literally.
	wildcardSearch, err := u.ListAccessRequests(ctx, "100%", 10, 0, []string{"admin@example.test"})
	if err != nil {
		t.Fatal(err)
	}
	if wildcardSearch.Total != 1 || len(wildcardSearch.Items) != 1 || wildcardSearch.Items[0].Email != "bob_100%@example.test" {
		t.Fatalf("unexpected %% search: %+v", wildcardSearch)
	}
	underscoreSearch, err := u.ListAccessRequests(ctx, "bob_1", 10, 0, []string{"admin@example.test"})
	if err != nil {
		t.Fatal(err)
	}
	if underscoreSearch.Total != 1 || underscoreSearch.Items[0].Email != "bob_100%@example.test" {
		t.Fatalf("unexpected _ search: %+v", underscoreSearch)
	}
	noMatchSearch, err := u.ListAccessRequests(ctx, "b_b", 10, 0, []string{"admin@example.test"})
	if err != nil {
		t.Fatal(err)
	}
	if noMatchSearch.Total != 0 || len(noMatchSearch.Items) != 0 {
		t.Fatalf("unescaped underscore matched: %+v", noMatchSearch)
	}

	// InviteEmail automatically deletes the access request.
	if _, err := u.InviteEmail(ctx, "alice@example.test", base.Add(time.Minute), base.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	afterInvite, err := u.ListAccessRequests(ctx, "alice", 10, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if afterInvite.Total != 0 {
		t.Fatalf("InviteEmail did not delete access request: %+v", afterInvite)
	}

	// DeleteAccessRequest removes a request.
	if err := u.DeleteAccessRequest(ctx, "carol@example.test"); err != nil {
		t.Fatal(err)
	}
	afterDelete, err := u.ListAccessRequests(ctx, "carol", 10, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if afterDelete.Total != 0 {
		t.Fatalf("DeleteAccessRequest did not delete request: %+v", afterDelete)
	}
}
