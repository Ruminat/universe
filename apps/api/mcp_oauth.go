package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"universe-api/internal/storage"
)

const (
	codexClient         = "codex"
	claudeClient        = "claude"
	antigravityClient   = "antigravity"
	chatGPTClient       = "chatgpt"
	chatGPTCallback     = "https://chatgpt.com/connector_platform_oauth_redirect"
	antigravityCallback = "https://antigravity.google/oauth-callback"
	antigravityAltCB    = "https://antigravity.google.com/oauth/callback"
	travelScope         = storage.TravelReadScope
	readScope           = storage.UniverseReadScope
	sortScope           = "sort:documents"
	fullScope           = "manage:universe"
	oauthCodeLifetime   = 5 * time.Minute
	sortAccessLifetime  = 30 * 24 * time.Hour
	oauthAccessLifetime = time.Hour
)

var (
	pkceVerifier    = regexp.MustCompile(`^[a-zA-Z0-9._~-]{43,128}$`)
	sortPermissions = []string{
		"read:naming", "read:trip",
		"read:document", "write:document", "history:document", "rollback:document",
		"read:event", "write:event", "history:event", "rollback:event",
		"read:medicine", "write:medicine", "history:medicine", "rollback:medicine",
	}
)

type authorizationCode struct {
	userID, sessionHash, redirect, challenge string
	expires                                  time.Time
	exchanging                               bool
	token                                    string
	refreshToken, scope, client              string
	grant                                    storage.Agent
}

// The single API process keeps only short-lived, unredeemed codes. Restarting
// it cancels pending handshakes. Issued and revoked grants live in Universe.
type mcpOAuth struct {
	chatGPTSecret string
	api           *universeAPI
	mu            sync.Mutex
	codes         map[string]authorizationCode
	tokenRate     requestLimiter
}

func registerMCPOAuth(mux, authenticated *http.ServeMux, api *universeAPI) {
	o := &mcpOAuth{api: api, codes: make(map[string]authorizationCode), chatGPTSecret: os.Getenv("UNIVERSE_CHATGPT_CLIENT_SECRET")}
	resourceScopes := []string{fullScope}
	serverScopes := []string{fullScope, sortScope}
	authMethods := []string{"none"}
	if o.chatGPTSecret != "" {
		resourceScopes = append(resourceScopes, readScope, travelScope)
		serverScopes = append(serverScopes, readScope, travelScope)
		authMethods = append(authMethods, "client_secret_basic", "client_secret_post")
	}
	origin := api.sessions.origin
	resource := func(w http.ResponseWriter, _ *http.Request) {
		privateResponse(w)
		writeJSON(w, map[string]any{
			"resource":              origin + "/mcp",
			"authorization_servers": []string{origin},
			"scopes_supported":      resourceScopes,
		})
	}
	discovery := func(w http.ResponseWriter, _ *http.Request) {
		privateResponse(w)
		writeJSON(w, map[string]any{
			"issuer":                                         origin,
			"authorization_endpoint":                         origin + "/api/oauth/authorize",
			"token_endpoint":                                 origin + "/api/oauth/token",
			"response_types_supported":                       []string{"code"},
			"grant_types_supported":                          []string{"authorization_code", "refresh_token"},
			"token_endpoint_auth_methods_supported":          authMethods,
			"code_challenge_methods_supported":               []string{"S256"},
			"authorization_response_iss_parameter_supported": true,
			"scopes_supported":                               serverScopes,
		})
	}
	// The Worker maps public discovery URLs into the existing nginx /api/ route.
	mux.HandleFunc("GET /api/oauth/resource", resource)
	mux.HandleFunc("GET /api/oauth/metadata", discovery)
	mux.HandleFunc("GET /api/oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		privateResponse(w)
		q, errCode := o.authorizationParams(r)
		if errCode != "" {
			if r.Method == http.MethodGet && q.Get("client_id") == chatGPTClient {
				result := url.Values{"error": {errCode}, "state": {q.Get("state")}, "iss": {origin}}
				w.Header().Set("Location", chatGPTCallback+"?"+result.Encode())
				w.WriteHeader(http.StatusFound)
			} else {
				oauthError(w, errCode)
			}
			return
		}
		loginPage(w, r)
	})
	mux.HandleFunc("POST /api/oauth/token", requestTimeout(o.exchange, 5*time.Second))
	authenticated.HandleFunc("GET /oauth/connections", func(w http.ResponseWriter, r *http.Request) {
		grants, err := api.db.BrowserAgentGrants(r.Context(), principal(r).userID, sortScope, fullScope, travelScope)
		if err != nil {
			apiError(w, err)
			return
		}
		writeJSON(w, grants)
	})
	authenticated.HandleFunc("DELETE /oauth/connections", func(w http.ResponseWriter, r *http.Request) {
		if err := api.db.RevokeBrowserAgentGrants(r.Context(), principal(r).userID, sortScope, fullScope, travelScope); err != nil {
			apiError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	authenticated.HandleFunc("GET /oauth/consent", o.consent)
	authenticated.HandleFunc("POST /oauth/consent", o.consent)
}

func oauthError(w http.ResponseWriter, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusBadRequest)
	writeJSON(w, map[string]string{"error": code})
}

func loopbackCallbackAllowed(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	return err == nil && port != 0 && strings.HasPrefix(u.Path, "/")
}

func antigravityCallbackAllowed(raw string) bool {
	if raw == antigravityCallback || raw == antigravityAltCB {
		return true
	}
	return loopbackCallbackAllowed(raw)
}

func callbackAllowed(raw, resource string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") {
		return false
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return false
	}
	callback := "http://" + u.Hostname() + ":" + strconv.FormatUint(port, 10) + "/callback"
	// Codex binds pre-registered clients to a path derived from the MCP URL.
	hash := sha256.Sum256([]byte(resource))
	return raw == callback || raw == callback+"/"+base64.RawURLEncoding.EncodeToString(hash[:9])
}

func singleOAuthParams(values url.Values) bool {
	for _, entries := range values {
		if len(entries) != 1 {
			return false
		}
	}
	return true
}

func (o *mcpOAuth) authorizationParams(r *http.Request) (url.Values, string) {
	if len(r.URL.RawQuery) > 4096 {
		return nil, "invalid_request"
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || !singleOAuthParams(q) || q.Get("response_type") != "code" ||
		q.Get("state") == "" || len(q.Get("state")) > 512 {
		return nil, "invalid_request"
	}
	client := q.Get("client_id")
	redirect := q.Get("redirect_uri")
	resource := o.api.sessions.origin + "/mcp"
	switch client {
	case codexClient:
		if !callbackAllowed(redirect, resource) {
			return nil, "invalid_request"
		}
	case claudeClient:
		if !loopbackCallbackAllowed(redirect) {
			return nil, "invalid_request"
		}
	case antigravityClient:
		if !antigravityCallbackAllowed(redirect) {
			return nil, "invalid_request"
		}
	case chatGPTClient:
		if o.chatGPTSecret == "" || redirect != chatGPTCallback {
			return nil, "invalid_request"
		}
	default:
		return nil, "invalid_request"
	}
	// Only return parameters with an error after verifying the client, callback
	// and state. The authorize handler can now send that error to ChatGPT.
	challenge, err := base64.RawURLEncoding.Strict().DecodeString(q.Get("code_challenge"))
	if q.Get("code_challenge_method") != "S256" || err != nil || len(challenge) != sha256.Size || len(q.Get("code_challenge")) != 43 {
		return q, "invalid_request"
	}
	if (q.Has("resource") || client == chatGPTClient) && q.Get("resource") != resource {
		if (client != antigravityClient && client != claudeClient) || strings.TrimRight(q.Get("resource"), "/") != resource {
			return q, "invalid_target"
		}
	}
	// Clients may request every scope from protected-resource discovery. Issue
	// only the profile registered for this client and disclose it at consent.
	offered := strings.TrimSpace(q.Get("scope"))
	scopes := strings.Fields(offered)
	slices.Sort(scopes)
	legacyDiscovery := o.chatGPTSecret != "" && slices.Equal(scopes, []string{fullScope, travelScope})
	discovery := o.chatGPTSecret != "" && slices.Equal(scopes, []string{fullScope, travelScope, readScope})
	compatDiscovery := slices.Equal(scopes, []string{fullScope, readScope}) ||
		slices.Equal(scopes, []string{fullScope, travelScope, readScope}) ||
		slices.Equal(scopes, []string{fullScope, travelScope})
	scope := fullScope
	if client == chatGPTClient {
		scope = readScope
		if offered == travelScope || legacyDiscovery {
			scope = travelScope
		}
	} else if offered == sortScope {
		scope = sortScope
	}
	allowedDiscovery := discovery || legacyDiscovery
	if client == antigravityClient || client == claudeClient {
		allowedDiscovery = allowedDiscovery || compatDiscovery
	}
	if offered != "" && offered != scope && !allowedDiscovery {
		return q, "invalid_scope"
	}
	q.Set("scope", scope)
	return q, ""
}

func (o *mcpOAuth) consent(w http.ResponseWriter, r *http.Request) {
	q, errCode := o.authorizationParams(r)
	if errCode != "" {
		oauthError(w, errCode)
		return
	}
	userID := principal(r).userID
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]string{"email": principal(r).email, "scope": q.Get("scope")})
		return
	}
	var decision struct {
		Allow *bool  `json:"allow"`
		Scope string `json:"scope,omitempty"`
	}
	if err := decodeBody(w, r, 512, &decision, true); err != nil || decision.Allow == nil {
		oauthError(w, "invalid_request")
		return
	}
	// A consent page opened before this profile existed cannot approve the
	// broader default on submit. Require the actual displayed scope.
	if *decision.Allow && q.Get("scope") == readScope && decision.Scope != readScope {
		oauthError(w, "invalid_scope")
		return
	}
	result := url.Values{"state": {q.Get("state")}, "iss": {o.api.sessions.origin}}
	if *decision.Allow {
		code := randomToken()
		now := o.api.sessions.now()
		o.mu.Lock()
		for key, old := range o.codes {
			if !old.expires.After(now) {
				delete(o.codes, key)
			}
		}
		if len(o.codes) >= 256 {
			o.mu.Unlock()
			throttled(w)
			return
		}
		o.codes[code] = authorizationCode{
			client:      q.Get("client_id"),
			userID:      userID,
			sessionHash: o.api.sessions.hash(o.api.sessions.token(r)),
			redirect:    q.Get("redirect_uri"),
			challenge:   q.Get("code_challenge"),
			scope:       q.Get("scope"),
			expires:     now.Add(oauthCodeLifetime),
		}
		o.mu.Unlock()
		result.Set("code", code)
	} else {
		result.Set("error", "access_denied")
	}
	writeJSON(w, map[string]string{"redirect": q.Get("redirect_uri") + "?" + result.Encode()})
}

func (o *mcpOAuth) exchange(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	w.Header().Set("Pragma", "no-cache")
	if !o.tokenRate.allow("token", 120) {
		throttled(w)
		return
	}
	mediaType, _, mediaErr := mime.ParseMediaType(r.Header.Get("Content-Type"))
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if mediaErr != nil || mediaType != "application/x-www-form-urlencoded" || r.Header.Get("Cookie") != "" ||
		r.URL.RawQuery != "" || r.ParseForm() != nil || !singleOAuthParams(r.PostForm) {
		oauthError(w, "invalid_request")
		return
	}
	form := r.PostForm
	client := o.tokenClient(r)
	if client == "" {
		if len(r.Header.Values("Authorization")) != 0 {
			w.Header().Set("WWW-Authenticate", `Basic realm="Universe OAuth"`)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			writeJSON(w, map[string]string{"error": "invalid_client"})
		} else {
			oauthError(w, "invalid_client")
		}
		return
	}
	requireResource := client == chatGPTClient && form.Get("grant_type") == "authorization_code"
	if (form.Has("resource") || requireResource) && form.Get("resource") != o.api.sessions.origin+"/mcp" {
		if (client != antigravityClient && client != claudeClient) || strings.TrimRight(form.Get("resource"), "/") != o.api.sessions.origin+"/mcp" {
			oauthError(w, "invalid_target")
			return
		}
	}
	switch form.Get("grant_type") {
	case "refresh_token":
		o.refresh(w, r, form, client)
	case "authorization_code":
		o.exchangeCode(w, r, form, client)
	default:
		oauthError(w, "unsupported_grant_type")
	}
}

func (o *mcpOAuth) tokenClient(r *http.Request) string {
	form := r.PostForm
	client, secret := form.Get("client_id"), form.Get("client_secret")
	if len(r.Header.Values("Authorization")) != 0 {
		var basic bool
		client, secret, basic = r.BasicAuth()
		if !basic || len(r.Header.Values("Authorization")) != 1 || form.Has("client_secret") || (form.Has("client_id") && form.Get("client_id") != client) {
			return ""
		}
	} else if (client == codexClient && !form.Has("client_secret")) || ((client == antigravityClient || client == claudeClient) && secret == "") {
		return client
	}
	if (client == antigravityClient || client == claudeClient) && secret == "" {
		return client
	}
	if client == chatGPTClient && o.chatGPTSecret != "" && subtle.ConstantTimeCompare([]byte(secret), []byte(o.chatGPTSecret)) == 1 {
		return chatGPTClient
	}
	return ""
}

func (o *mcpOAuth) exchangeCode(w http.ResponseWriter, r *http.Request, form url.Values, client string) {
	key, verifier := form.Get("code"), form.Get("code_verifier")
	digest := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(digest[:])
	now := o.api.sessions.now()
	o.mu.Lock()
	code, ok := o.codes[key]
	valid := ok && code.client == client && code.expires.After(now) && pkceVerifier.MatchString(verifier) && code.redirect == form.Get("redirect_uri") &&
		subtle.ConstantTimeCompare([]byte(code.challenge), []byte(challenge)) == 1
	busy := valid && code.exchanging
	if valid && !busy {
		code.exchanging = true
		if code.token == "" {
			code.token = mcpAgentPrefix + randomToken()
			code.grant = storage.Agent{
				ID:        randomToken()[:32],
				Scopes:    sortPermissions,
				ExpiresAt: now.Add(sortAccessLifetime).Unix(),
			}
			if code.scope != sortScope {
				switch code.scope {
				case readScope:
					code.grant.Scopes = []string{readScope}
				case travelScope:
					code.grant.Scopes = []string{"read:trip", "read:event"}
				default:
					code.grant.Scopes = fullOAuthPermissions()
				}
				code.grant.ExpiresAt = now.Add(oauthAccessLifetime).Unix()
				code.refreshToken = o.refreshToken(code.grant.ID, randomToken())
			}
		}
		o.codes[key] = code
	}
	o.mu.Unlock()
	if !valid {
		oauthError(w, "invalid_grant")
		return
	}
	if busy {
		w.Header().Set("Retry-After", "1")
		apiStatus(w, http.StatusServiceUnavailable)
		return
	}
	consumed := false
	defer func() {
		o.mu.Lock()
		defer o.mu.Unlock()
		if consumed {
			delete(o.codes, key)
		} else if pending, ok := o.codes[key]; ok {
			pending.exchanging = false
			o.codes[key] = pending
		}
	}()
	id, err := o.api.db.SessionUserID(r.Context(), code.sessionHash, now)
	if err != nil {
		apiError(w, err)
		return
	}
	if id != code.userID {
		consumed = true
		oauthError(w, "invalid_grant")
		return
	}
	// Keep the same grant and token on retry, including after an ambiguous commit.
	request := storage.Request{UserID: id, Key: code.client + "-" + code.grant.ID, Fingerprint: code.scope}
	grant, err := o.api.db.GrantBrowserAgent(r.Context(), code.grant, code.token, code.refreshToken, request)
	if errors.Is(err, storage.ErrConflict) || errors.Is(err, storage.ErrRevoked) {
		consumed = true
		oauthError(w, "invalid_grant")
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	consumed = true
	writeOAuthTokens(w, code.scope, code.token, code.refreshToken, grant.ExpiresAt-now.Unix())
}

func fullOAuthPermissions() []string {
	kinds := []storage.ContentKind{
		storage.Billing, storage.Catalog, storage.Document, storage.Event,
		storage.Medicine, storage.Naming, storage.Phrasebook, storage.Politics, storage.Trip,
	}
	scopes := []string{
		storage.FlashcardReadScope, storage.FlashcardWriteScope,
		storage.PageReadScope, storage.PageWriteScope,
	}
	for _, kind := range kinds {
		if kind.Valid() {
			for _, verb := range []string{"read", "write", "history", "rollback"} {
				scopes = append(scopes, verb+":"+string(kind))
			}
		}
	}
	return scopes
}

const oauthRefreshPrefix = "universe_oauth_refresh_"

func (o *mcpOAuth) refreshToken(id, nonce string) string {
	body := oauthRefreshPrefix + id + "." + nonce
	signature := o.api.sessions.hash("universe mcp refresh v1\x00" + o.api.sessions.origin + "\x00" + body)
	return body + "." + signature
}

func (o *mcpOAuth) refresh(w http.ResponseWriter, r *http.Request, form url.Values, client string) {
	presented := form.Get("refresh_token")
	body, ok := strings.CutPrefix(presented, oauthRefreshPrefix)
	id, rest, _ := strings.Cut(body, ".")
	nonce, signature, _ := strings.Cut(rest, ".")
	if !ok || !hexToken(id, 32) || !hexToken(nonce, 64) || !hexToken(signature, 64) ||
		subtle.ConstantTimeCompare([]byte(presented), []byte(o.refreshToken(id, nonce))) != 1 {
		oauthError(w, "invalid_grant")
		return
	}
	scope, grantKey, err := o.api.db.BrowserRefreshGrant(r.Context(), id)
	if errors.Is(err, storage.ErrRevoked) {
		oauthError(w, "invalid_grant")
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	expectedGrantKey := ""
	if boundClient, bound := strings.CutSuffix(grantKey, "-"+id); bound && boundClient != "" {
		if boundClient != client {
			oauthError(w, "invalid_grant")
			return
		}
		expectedGrantKey = grantKey
	}
	if (client == chatGPTClient && scope != travelScope && scope != readScope) || ((client == codexClient || client == claudeClient || client == antigravityClient) && scope != fullScope) {
		oauthError(w, "invalid_grant")
		return
	}
	if form.Has("scope") && form.Get("scope") != scope {
		oauthError(w, "invalid_scope")
		return
	}
	nextRefresh := o.refreshToken(id, o.api.sessions.hash("universe mcp refresh next v1\x00"+presented))
	nextAccess := mcpAgentPrefix + o.api.sessions.hash("universe mcp access next v1\x00"+presented)
	now := o.api.sessions.now()
	expiry, err := o.api.db.RotateBrowserAgent(r.Context(), id, scope, expectedGrantKey, presented, nextRefresh, nextAccess, now, now.Add(oauthAccessLifetime))
	if errors.Is(err, storage.ErrRevoked) {
		oauthError(w, "invalid_grant")
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeOAuthTokens(w, scope, nextAccess, nextRefresh, expiry-now.Unix())
}

func writeOAuthTokens(w http.ResponseWriter, scope, access, refresh string, expiresIn int64) {
	writeJSON(w, struct {
		Access    string `json:"access_token"`
		Refresh   string `json:"refresh_token,omitempty"`
		TokenType string `json:"token_type"`
		Scope     string `json:"scope"`
		ExpiresIn int64  `json:"expires_in"`
	}{access, refresh, "Bearer", scope, expiresIn})
}
