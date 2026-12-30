package main

import (
	"context"
	"errors"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func TestAdminAllowlist(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	a.invites = true
	if err := a.configureAdmins(""); err != nil {
		t.Fatal(err)
	}
	if a.isAdmin(a.email) {
		t.Fatal("empty administrator configuration granted the owner admin rights")
	}
	const adminEmail = "second-admin@example.test"
	if err := a.configureAdmins(" second-admin@EXAMPLE.test "); err != nil {
		t.Fatal(err)
	}
	if a.isAdmin("SECOND-ADMIN@example.test") {
		t.Fatal("configured admin also granted access to a distinct local part")
	}
	now := time.Now()
	a.now = func() time.Time { return now }
	sent := make(chan string, 1)
	a.send = func(_ context.Context, _, code string) error { sent <- code; return nil }
	requestCode := func(email string) string {
		t.Helper()
		body := jsonBody(t, map[string]string{"email": email})
		challenge := field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
		return jsonBody(t, map[string]string{"challenge": challenge, "code": receiveEmailCode(t, sent)})
	}
	admin := field(t, loginRequest(a, "verify", requestCode(adminEmail), "", testAPIOrigin), "token")
	if account := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", admin, "", ""), 200); !account.Admin || !account.CanInvite || account.LegacyOwner {
		t.Fatalf("unexpected administrator permissions: admin=%t, invite=%t, owner=%t", account.Admin, account.CanInvite, account.LegacyOwner)
	}

	const path = "/api/v1/admin/allowlist"
	const guestEmail = "invitee@example.test"
	const guest = `{"email":"invitee@example.test"}`
	expectStatus(t, requestAPI(f.mux, "GET", path, randomToken(), "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, testAPISessionToken, "", guest), 403)
	expectStatus(t, loginRequest(a, "invite", guest, testAPISessionToken, ""), 403)
	expectStatus(t, loginRequest(a, "preview", guest, "", testAPIOrigin), 404)
	for _, email := range []string{a.email, adminEmail} {
		expectStatus(t, requestAPI(f.mux, "DELETE", path, admin, "", jsonBody(t, map[string]string{"email": email})), 403)
	}

	expectStatus(t, loginRequest(a, "invite", guest, admin, ""), 200)
	if list := readResult[[]storage.LoginAccess](t, requestAPI(f.mux, "GET", path, admin, "", ""), 200); len(list) != 1 || list[0].Email != guestEmail || list[0].ExpiresAt == nil {
		t.Fatal("pending invite is missing from the allowlist")
	}
	verification := requestCode(guestEmail)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, admin, "", guest), 204)
	expectStatus(t, loginRequest(a, "verify", verification, "", testAPIOrigin), 401)

	now = now.Add(time.Minute)
	expectStatus(t, loginRequest(a, "invite", guest, admin, ""), 200)
	token := field(t, loginRequest(a, "verify", requestCode(guestEmail), "", testAPIOrigin), "token")
	account := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", token, "", ""), 200)
	if !account.Authenticated || account.Admin {
		t.Fatal("invite did not create an ordinary account")
	}
	if _, err := f.universe.ChangeState(t.Context(), storage.Request{UserID: account.UserID, Actor: "user"}, nil, map[string]bool{"guest-fold": true}); err != nil {
		t.Fatal(err)
	}
	if list := readResult[[]storage.LoginAccess](t, requestAPI(f.mux, "GET", path, admin, "", ""), 200); len(list) != 1 || list[0].ExpiresAt != nil {
		t.Fatal("activated invite is missing from the allowlist")
	}
	expires := now.Add(time.Hour)
	if _, err := f.universe.GrantBrowserAgent(t.Context(), storage.Agent{ID: "test-grant", ExpiresAt: expires.Unix()}, "agent", "refresh",
		storage.Request{UserID: account.UserID, Key: "test-grant", Fingerprint: fullScope}); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, requestAPI(f.mux, "DELETE", path, admin, "", guest), 204)
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", token, "", ""), 401)
	// The rollback API looks up guests and creates invited accounts using only users.email.
	var oldLoginMatches int
	if err := f.db.QueryRowContext(t.Context(), "SELECT count(*) FROM users WHERE email = ?", guestEmail).Scan(&oldLoginMatches); err != nil || oldLoginMatches != 0 {
		t.Fatalf("previous API found a revoked guest: matches=%d err=%v", oldLoginMatches, err)
	}
	if _, err := f.db.ExecContext(t.Context(), "INSERT INTO users(id, email) VALUES (?, ?)", randomToken()[:32], guestEmail); err == nil {
		t.Fatal("previous API could assign the reserved guest address to a second account")
	}
	if _, err := f.db.ExecContext(t.Context(), "UPDATE users SET email = ? WHERE legacy_owner = 1", guestEmail); err == nil {
		t.Fatal("reserved guest address could be reassigned to an existing account")
	}
	if _, err := f.universe.RotateBrowserAgent(t.Context(), "test-grant", fullScope, "", "refresh", "next-refresh", "next-agent", now, expires); !errors.Is(err, storage.ErrRevoked) {
		t.Fatalf("revoked account could still renew Codex access: %v", err)
	}
	expectStatus(t, requestAPI(f.mux, "GET", "/api/v1/state", admin, "", ""), 200)

	now = now.Add(time.Minute)
	expectStatus(t, loginRequest(a, "invite", guest, admin, ""), 200)
	token = field(t, loginRequest(a, "verify", requestCode(guestEmail), "", testAPIOrigin), "token")
	if reopened := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", token, "", ""), 200); reopened.UserID != account.UserID {
		t.Fatal("re-inviting created a different account")
	}
	state, err := f.universe.ReadState(t.Context(), account.UserID)
	if err != nil || !state.Values["guest-fold"] {
		t.Fatalf("reopened account lost its saved state: %v", err)
	}
}

func TestAdminAccessRequests(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	a.invites = true
	const adminEmail = "admin-req@example.test"
	if err := a.configureAdmins(adminEmail); err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_700_000_000, 0).UTC()
	a.now = func() time.Time { return now }
	sent := make(chan string, 1)
	a.send = func(_ context.Context, _, code string) error { sent <- code; return nil }
	challenge := field(t, loginRequest(a, "request", jsonBody(t, map[string]string{"email": adminEmail}), "", testAPIOrigin), "challenge")
	admin := field(t, loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": challenge, "code": receiveEmailCode(t, sent)}), "", testAPIOrigin), "token")

	const path = "/api/v1/admin/access-requests"
	// Access control checks.
	expectStatus(t, requestAPI(f.mux, "GET", path, randomToken(), "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", path, testAPISessionToken, "", ""), 403)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, testAPISessionToken, "", `{"email":"a@example.test"}`), 403)
	expectStatus(t, requestAPI(f.mux, "GET", path+"?limit=0", admin, "", ""), 400)
	expectStatus(t, requestAPI(f.mux, "GET", path+"?offset=-1", admin, "", ""), 400)
	expectStatus(t, requestAPI(f.mux, "DELETE", path, admin, "", `{"email":"not-an-email"}`), 400)

	// Seed requests including an admin email (must be excluded) and special LIKE chars.
	for i, item := range []struct {
		email    string
		provider string
	}{
		{"alpha@example.test", "email"},
		{"beta_50%@example.test", "google"},
		{"gamma@example.test", "email"},
		{adminEmail, "google"},
	} {
		if err := f.universe.RecordAccessRequest(t.Context(), item.email, item.provider, now.Add(time.Duration(i)*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}

	// Pagination.
	p1 := readResult[storage.AccessRequestPage](t, requestAPI(f.mux, "GET", path+"?limit=2&offset=0", admin, "", ""), 200)
	if p1.Total != 3 || !p1.HasMore || p1.Limit != 2 || p1.Offset != 0 || len(p1.Items) != 2 {
		t.Fatalf("unexpected page 1: %+v", p1)
	}
	if p1.Items[0].Email != "gamma@example.test" || p1.Items[1].Email != "beta_50%@example.test" {
		t.Fatalf("unexpected page 1 items: %+v", p1.Items)
	}
	p2 := readResult[storage.AccessRequestPage](t, requestAPI(f.mux, "GET", path+"?limit=2&offset=2", admin, "", ""), 200)
	if p2.Total != 3 || p2.HasMore || len(p2.Items) != 1 || p2.Items[0].Email != "alpha@example.test" {
		t.Fatalf("unexpected page 2: %+v", p2)
	}

	// Escaped LIKE search.
	search := readResult[storage.AccessRequestPage](t, requestAPI(f.mux, "GET", path+"?q=50%25", admin, "", ""), 200)
	if search.Total != 1 || len(search.Items) != 1 || search.Items[0].Email != "beta_50%@example.test" {
		t.Fatalf("unexpected %% search: %+v", search)
	}

	// Approving via /api/login/invite removes request and adds to allowlist.
	expectStatus(t, loginRequest(a, "invite", `{"email":"alpha@example.test"}`, admin, ""), 200)
	afterApprove := readResult[storage.AccessRequestPage](t, requestAPI(f.mux, "GET", path+"?q=alpha", admin, "", ""), 200)
	if afterApprove.Total != 0 {
		t.Fatalf("approved email still in access requests: %+v", afterApprove)
	}

	// Dismissing via DELETE removes request.
	expectStatus(t, requestAPI(f.mux, "DELETE", path, admin, "", `{"email":"gamma@example.test"}`), 204)
	afterDismiss := readResult[storage.AccessRequestPage](t, requestAPI(f.mux, "GET", path, admin, "", ""), 200)
	if afterDismiss.Total != 1 || afterDismiss.Items[0].Email != "beta_50%@example.test" {
		t.Fatalf("unexpected requests after dismiss: %+v", afterDismiss)
	}
}
