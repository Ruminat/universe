package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"universe-api/internal/storage"
)

func TestInvitedEmailAccountLifecycle(t *testing.T) {
	t.Parallel()
	testInvitedEmailAccountLifecycle(t, testUniverse(t))
}

func testInvitedEmailAccountLifecycle(t *testing.T, f universeFixture) {
	t.Helper()
	a := f.sessions
	a.invites = true
	now := time.Now().Truncate(time.Second)
	a.now = func() time.Time { return now }
	const email = "new.user+test@example.test"
	const emailBody = `{"email":"new.user+test@EXAMPLE.test"}`
	sent := make(chan string, 4)
	a.send = func(_ context.Context, address, value string) error {
		if address != email {
			t.Error("delivery to unexpected address")
		}
		sent <- value
		return nil
	}

	dummy := field(t, loginRequest(a, "request", emailBody, "", testAPIOrigin), "challenge")
	uninvitedCode := receiveEmailCode(t, sent)
	uninvitedReply := loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": dummy, "code": uninvitedCode}), "", testAPIOrigin)
	expectStatus(t, uninvitedReply, 403)
	var inviteNotice struct {
		InviteRequired bool   `json:"inviteRequired"`
		Email          string `json:"email"`
	}
	if err := json.Unmarshal(uninvitedReply.Body.Bytes(), &inviteNotice); err != nil || !inviteNotice.InviteRequired || inviteNotice.Email != email {
		t.Fatalf("unexpected uninvited verify payload: %s (%v)", uninvitedReply.Body.String(), err)
	}
	expectStatus(t, loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": dummy, "code": uninvitedCode}), "", testAPIOrigin), 401)
	expectStatus(t, loginRequest(a, "invite", emailBody, "", testAPIOrigin), 401)
	expectStatus(t, loginRequest(a, "invite", emailBody, testAPISessionToken, "https://other.example.test"), 403)
	expectStatus(t, loginRequest(a, "invite", `{"email":"Person@EXAMPLE.TEST"}`, testAPISessionToken, ""), 409)
	cookieHeaders := map[string]string{
		"Content-Type": "application/json",
		"Cookie":       sessionCookie + "=" + testAPISessionToken,
		"Origin":       testAPIOrigin,
	}
	expectStatus(t, requestWithHeaders(f.mux, "POST", "/api/login/invite", emailBody, cookieHeaders), 401)
	cookieHeaders[sessionContextHeader] = a.sessionContext(testAPISessionToken)
	invite := field(t, requestWithHeaders(f.mux, "POST", "/api/login/invite", emailBody, cookieHeaders), "expires")
	if invite != now.Add(inviteLifetime).UTC().Format(time.RFC3339) || len(sent) != 0 {
		t.Fatal("invitation had an unexpected expiry or sent mail before it was requested")
	}
	now = now.Add(time.Minute)
	if field(t, loginRequest(a, "invite", emailBody, testAPISessionToken, ""), "expires") != invite {
		t.Fatal("a retry renewed an outstanding invitation")
	}
	challenge := field(t, loginRequest(a, "request", emailBody, "", testAPIOrigin), "challenge")
	retry := field(t, loginRequest(a, "request", emailBody, "", testAPIOrigin), "challenge")
	if challenge == retry || len(challenge) != len(retry) || len(dummy) != len(challenge) {
		t.Fatal("real, reused and dummy challenges must use the same opaque format")
	}
	code := receiveEmailCode(t, sent)
	var accounts int
	if err := f.db.QueryRowContext(t.Context(), `SELECT count(*) FROM users WHERE email = ?`, email).Scan(&accounts); err != nil || accounts != 0 {
		t.Fatalf("unverified address created a user: %v", err)
	}

	secondProcess, err := newSessionAuth("", a.email, a.origin, a.key, "unused", "unused")
	if err != nil {
		t.Fatal(err)
	}
	secondProcess.invites, secondProcess.now = true, a.now
	if err := secondProcess.useDatabase(t.Context(), f.universe); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": dummy, "code": code}), "", testAPIOrigin), 401)
	responses := make(chan struct {
		status int
		token  string
	}, 2)
	for i, auth := range []*sessionAuth{a, secondProcess} {
		verification := jsonBody(t, map[string]string{"challenge": []string{challenge, retry}[i], "code": code})
		go func() {
			response := loginRequest(auth, "verify", verification, "", testAPIOrigin)
			token := ""
			if response.Code == 200 {
				for _, cookie := range response.Result().Cookies() {
					if cookie.Name == sessionCookie {
						token = cookie.Value
					}
				}
			}
			responses <- struct {
				status int
				token  string
			}{response.Code, token}
		}()
	}
	first, second := <-responses, <-responses
	if first.status == 401 {
		first, second = second, first
	}
	if first.status != 200 || first.token == "" || second.status != 401 {
		t.Fatalf("code verification was not one-time: %d and %d", first.status, second.status)
	}
	token := first.token

	status := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", token, "", ""), 200)
	if !status.Authenticated || status.Email != email || status.LegacyOwner || status.CanInvite || status.UserID == a.ownerID || len(status.UserID) != 32 {
		t.Fatal("invited session did not open a separate account")
	}
	owner := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", testAPISessionToken, "", ""), 200)
	if !owner.CanInvite || owner.Email != a.email {
		t.Fatal("owner session has unexpected account details")
	}
	guest := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", "", "", ""), 200)
	if guest.Authenticated || guest.Email != "" {
		t.Fatal("anonymous session exposed account details")
	}
	const statePath = "/api/v1/state"
	expectStatus(t, requestAPI(f.mux, "GET", "/api/auth", token, "", ""), 401)
	expectStatus(t, loginRequest(a, "invite", `{"email":"third@example.test"}`, token, ""), 403)
	expectStatus(t, loginRequest(a, "invite", emailBody, testAPISessionToken, ""), 409)
	expectStatus(t, requestAPI(f.mux, "PATCH", statePath, testAPISessionToken, "invite-test-state",
		`{"revision":0,"values":{"fold.owner-probe":true}}`), 200)
	if response := requestAPI(f.mux, "GET", statePath, token, "", ""); response.Code != 200 || strings.Contains(response.Body.String(), "owner-probe") {
		t.Fatal("invited account saw owner state")
	}

	if err := f.db.QueryRowContext(t.Context(), `SELECT count(*) FROM auth_invites WHERE email = ?`, email).Scan(&accounts); err != nil || accounts != 0 {
		t.Fatalf("used invitation was retained: %v", err)
	}
	now = now.Add(time.Minute)
	a.invites = false
	challenge = field(t, loginRequest(a, "request", emailBody, "", testAPIOrigin), "challenge")
	code = receiveEmailCode(t, sent)
	newToken := field(t, loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": challenge, "code": code}), "", testAPIOrigin), "token")
	repeated := readResult[sessionStatus](t, requestAPI(f.mux, "GET", "/api/login/session", newToken, "", ""), 200)
	if repeated.UserID != status.UserID || newToken == token {
		t.Fatal("repeat sign-in did not open a new session for the same account")
	}
	expectStatus(t, loginRequest(a, "logout-all", `{}`, token, ""), 200)
	expectStatus(t, requestAPI(f.mux, "GET", statePath, token, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", statePath, newToken, "", ""), 401)
	expectStatus(t, requestAPI(f.mux, "GET", statePath, testAPISessionToken, "", ""), 200)
}

func TestInviteExpiryAndCodeAttemptLimit(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	now := time.Now()
	a.now = func() time.Time { return now }
	sent := make(chan string, 2)
	a.send = func(_ context.Context, _, value string) error { sent <- value; return nil }
	const email = "expiring@example.test"
	const body = `{"email":"expiring@example.test"}`
	expectStatus(t, loginRequest(a, "invite", body, testAPISessionToken, ""), 404)
	a.invites = true

	if _, err := f.universe.InviteEmail(t.Context(), email, now, now.Add(30*time.Second)); err != nil {
		t.Fatal(err)
	}
	challenge := field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
	code := receiveEmailCode(t, sent)
	verify := jsonBody(t, map[string]string{"challenge": challenge, "code": code})
	now = now.Add(30 * time.Second)
	expired := loginRequest(a, "verify", verify, "", testAPIOrigin)
	expectStatus(t, expired, 401)
	if !strings.Contains(expired.Body.String(), "истёк") {
		t.Fatal("expired code response does not explain how to proceed")
	}
	if _, err := f.universe.InviteEmail(t.Context(), email, now, now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, loginRequest(a, "verify", verify, "", testAPIOrigin), 401)
	now = now.Add(time.Minute)
	challenge = field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
	code = receiveEmailCode(t, sent)
	retry := field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
	for _, alias := range []string{challenge, retry, retry, challenge, retry} {
		wrong := jsonBody(t, map[string]string{"challenge": alias, "code": "wrong"})
		response := loginRequest(a, "verify", wrong, "", testAPIOrigin)
		expectStatus(t, response, 401)
		if response.Body.String() != expired.Body.String() {
			t.Fatal("code failure messages must not disclose challenge state")
		}
	}
	verify = jsonBody(t, map[string]string{"challenge": challenge, "code": code})
	expectStatus(t, loginRequest(a, "verify", verify, "", testAPIOrigin), 401)
}

func receiveEmailCode(t *testing.T, sent <-chan string) string {
	t.Helper()
	select {
	case code := <-sent:
		return code
	case <-time.After(5 * time.Second):
		t.Fatal("delivery did not start")
		return ""
	}
}

func TestEmailDeliveryResponseIsUniformAndDoesNotWaitForProvider(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	sent := make(chan string, 2)
	release := make(chan struct{})
	defer close(release)
	a.send = func(ctx context.Context, _, code string) error {
		sent <- code
		select {
		case <-release:
			return errors.New("ambiguous provider failure")
		case <-ctx.Done():
			return ctx.Err()
		}
	}

	server := httptest.NewServer(requestTimeout(a.handle, loginRequestTimeout))
	defer server.Close()
	client := server.Client()
	client.Timeout = time.Second
	request := func(email string) map[string]any {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
			server.URL+"/api/login/request", strings.NewReader(jsonBody(t, map[string]string{"email": email})))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", testAPIOrigin)
		response, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := response.Body.Close(); err != nil {
				t.Error(err)
			}
		}()
		if response.StatusCode != 200 || response.Header.Get("Retry-After") != "" ||
			response.Header.Get("X-Universe-Email-Delivery") != "" {
			t.Fatalf("unexpected public status: %d", response.StatusCode)
		}
		var result map[string]any
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}

	first := request(a.email)
	code := receiveEmailCode(t, sent)
	retry := request(a.email)
	dummy := request("unknown@example.test")
	firstChallenge, ok := first["challenge"].(string)
	if !ok || firstChallenge == "" {
		t.Fatal("missing challenge")
	}
	for _, reply := range []map[string]any{first, retry, dummy} {
		challenge, ok := reply["challenge"].(string)
		if !ok || len(challenge) != len(firstChallenge) || len(reply) != 3 ||
			reply["resendAfterSeconds"] != float64(60) || reply["expiresInSeconds"] != float64(600) {
			t.Fatal("public delivery responses expose different metadata")
		}
	}
	var reservations int
	if err := f.db.QueryRowContext(t.Context(), "SELECT count(*) FROM auth_email_sends").Scan(&reservations); err != nil || reservations != 1 {
		t.Fatalf("expected exactly one delivery reservation, got %d (%v)", reservations, err)
	}
	verify := jsonBody(t, map[string]any{"challenge": retry["challenge"], "code": code})
	expectStatus(t, loginRequest(a, "verify", verify, "", testAPIOrigin), 200)
	expectStatus(t, loginRequest(a, "verify", verify, "", testAPIOrigin), 401)
}

func TestDatabaseLoginRecoversPreviouslyPendingCode(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	now := a.now()
	id, code, err := createLoginCode()
	if err != nil {
		t.Fatal(err)
	}
	result, err := f.universe.BeginEmailLogin(t.Context(), a.email, storage.LoginChallenge{
		ID: id, Hash: a.hash(id + ":" + code), Expires: now.Add(time.Minute),
	}, now, false, false)
	if err != nil || !result.Started {
		t.Fatalf("create code: %v", err)
	}
	if _, err := f.db.ExecContext(t.Context(), "UPDATE auth_email_challenges SET challenge_id='pending:' || challenge_id"); err != nil {
		t.Fatal(err)
	}
	reply := loginRequest(a, "request", jsonBody(t, map[string]string{"email": a.email}), "", testAPIOrigin)
	verify := jsonBody(t, map[string]string{"challenge": field(t, reply, "challenge"), "code": code})
	expectStatus(t, loginRequest(a, "verify", verify, "", testAPIOrigin), 200)
}

func TestImportedOwnerChallengeRemainsVerifiable(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	state, revision, err := f.universe.ReadAuth(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	state.Challenge.ID = "imported-owner-challenge"
	state.Challenge.Hash = a.hash("imported-owner-challenge:123456")
	state.Challenge.Expires = a.now().Add(time.Minute)
	if err := f.universe.SaveAuth(t.Context(), state, revision); err != nil {
		t.Fatal(err)
	}
	const body = `{"challenge":"imported-owner-challenge","code":"123456"}`
	token := field(t, loginRequest(a, "verify", body, "", testAPIOrigin), "token")
	expectStatus(t, requestAPI(f.mux, "GET", "/api/auth", token, "", ""), 204)
	expectStatus(t, loginRequest(a, "verify", body, "", testAPIOrigin), 401)
}

func TestUninvitedEmailLoginRecordsAccessRequestOnlyWhenInvitesEnabled(t *testing.T) {
	t.Parallel()
	f := testUniverse(t)
	a := f.sessions
	now := time.Now().Truncate(time.Second)
	a.now = func() time.Time { return now }
	sent := make(chan string, 2)
	a.send = func(_ context.Context, _, code string) error { sent <- code; return nil }
	const email = "stranger@example.test"
	const body = `{"email":"stranger@example.test"}`

	// When invites are disabled, uninvited email does not receive a code.
	a.invites = false
	_ = field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
	if len(sent) != 0 {
		t.Fatal("uninvited address received a code while invites were disabled")
	}

	// When invites are enabled, user confirms email ownership and gets 403 inviteRequired.
	a.invites = true
	challenge := field(t, loginRequest(a, "request", body, "", testAPIOrigin), "challenge")
	code := receiveEmailCode(t, sent)
	expectStatus(t, loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": challenge, "code": "000000"}), "", testAPIOrigin), 401)
	if page, err := f.universe.ListAccessRequests(t.Context(), email, 10, 0, nil); err != nil || page.Total != 0 {
		t.Fatalf("wrong code recorded an access request: %+v (%v)", page, err)
	}
	reply := loginRequest(a, "verify", jsonBody(t, map[string]string{"challenge": challenge, "code": code}), "", testAPIOrigin)
	expectStatus(t, reply, 403)
	var payload struct {
		InviteRequired bool   `json:"inviteRequired"`
		Email          string `json:"email"`
	}
	if err := json.Unmarshal(reply.Body.Bytes(), &payload); err != nil || !payload.InviteRequired || payload.Email != email {
		t.Fatalf("unexpected 403 payload: %s (%v)", reply.Body.String(), err)
	}
	if len(reply.Result().Cookies()) != 0 {
		t.Fatal("inviteRequired response set a session cookie")
	}
	page, err := f.universe.ListAccessRequests(t.Context(), email, 10, 0, nil)
	if err != nil || page.Total != 1 || page.Items[0].Provider != "email" {
		t.Fatalf("expected recorded email access request, got %+v (%v)", page, err)
	}
}
