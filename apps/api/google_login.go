package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"universe-api/internal/storage"

	"golang.org/x/oauth2"
)

const (
	googleOAuthCookie    = "__Host-universe-google"
	googleOAuthLifetime  = 10 * time.Minute
	googleAuthURL        = "https://accounts.google.com/o/oauth2/v2/auth"
	googleTokenURL       = "https://oauth2.googleapis.com/token"
	googleUserInfoURL    = "https://openidconnect.googleapis.com/v1/userinfo"
	googleUserInfoMaxLen = 64 << 10
)

var googleNextSpacePage = regexp.MustCompile(`^/p/[a-z0-9][a-z0-9_-]{0,79}/$`)

type googleAuth struct {
	oauth       oauth2.Config
	userInfoURL string
	httpClient  *http.Client
	cookieAEAD  cipher.AEAD
}

type googleOAuthState struct {
	State     string `json:"state"`
	Verifier  string `json:"verifier"`
	Next      string `json:"next"`
	ExpiresAt int64  `json:"exp"`
}

type googleUserInfo struct {
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
}

func loadGoogleCredentials(clientID, clientSecret, credentialsFile string) (string, string, error) {
	clientID = strings.TrimSpace(clientID)
	clientSecret = strings.TrimSpace(clientSecret)
	credentialsFile = strings.TrimSpace(credentialsFile)
	if clientID == "" && clientSecret == "" && credentialsFile != "" {
		data, err := os.ReadFile(credentialsFile)
		if err != nil {
			return "", "", fmt.Errorf("read Google OAuth credentials: %w", err)
		}
		var parsed struct {
			Web *struct {
				ClientID     string `json:"client_id"`
				ClientSecret string `json:"client_secret"`
			} `json:"web"`
			ClientID     string `json:"client_id"`
			ClientSecret string `json:"client_secret"`
		}
		if err := json.Unmarshal(data, &parsed); err != nil {
			return "", "", fmt.Errorf("parse Google OAuth credentials: %w", err)
		}
		if parsed.Web != nil {
			clientID = strings.TrimSpace(parsed.Web.ClientID)
			clientSecret = strings.TrimSpace(parsed.Web.ClientSecret)
		} else {
			clientID = strings.TrimSpace(parsed.ClientID)
			clientSecret = strings.TrimSpace(parsed.ClientSecret)
		}
	}
	if (clientID == "") != (clientSecret == "") {
		return "", "", errors.New("incomplete Google OAuth configuration")
	}
	return clientID, clientSecret, nil
}

func (a *sessionAuth) configureGoogle(clientID, clientSecret string) error {
	clientID = strings.TrimSpace(clientID)
	clientSecret = strings.TrimSpace(clientSecret)
	if clientID == "" && clientSecret == "" {
		a.google = nil
		return nil
	}
	if clientID == "" || clientSecret == "" {
		return errors.New("incomplete Google OAuth configuration")
	}
	mac := hmac.New(sha256.New, []byte(a.key))
	_, _ = mac.Write([]byte("universe:google-oauth"))
	block, err := aes.NewCipher(mac.Sum(nil))
	if err != nil {
		return err
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return err
	}
	a.google = &googleAuth{
		oauth: oauth2.Config{
			ClientID:     clientID,
			ClientSecret: clientSecret,
			RedirectURL:  a.origin + "/api/login/google/callback",
			Scopes:       []string{"openid", "email", "profile"},
			Endpoint: oauth2.Endpoint{
				AuthURL:  googleAuthURL,
				TokenURL: googleTokenURL,
			},
		},
		userInfoURL: googleUserInfoURL,
		httpClient:  &http.Client{Timeout: 8 * time.Second},
		cookieAEAD:  aead,
	}
	return nil
}

func sanitizeGoogleNext(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") || strings.Contains(raw, "\\") {
		return "/"
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "" || parsed.Host != "" || parsed.User != nil {
		return "/"
	}
	switch parsed.Path {
	case "/", "/medicine/", "/travel/", "/random/", "/catalog/", "/flashcards/", "/login":
		return parsed.Path
	case "/api/oauth/authorize":
		if parsed.RawQuery == "" {
			return "/"
		}
		return parsed.Path + "?" + parsed.RawQuery
	default:
		if googleNextSpacePage.MatchString(parsed.Path) {
			return parsed.Path
		}
		return "/"
	}
}

func clearGoogleOAuthCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     googleOAuthCookie,
		Path:     "/",
		Secure:   true,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func googleErrorRedirect(code string) string {
	return "/login#google-error=" + url.QueryEscape(code)
}

func googleInviteRequiredRedirect(email string) string {
	return "/login#invite-required=1&email=" + url.QueryEscape(email)
}

func (a *sessionAuth) handleGoogleStart(w http.ResponseWriter, r *http.Request) {
	if a.google == nil {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	state := randomToken()
	verifier := oauth2.GenerateVerifier()
	next := sanitizeGoogleNext(r.URL.Query().Get("next"))
	payload, err := json.Marshal(googleOAuthState{
		State:     state,
		Verifier:  verifier,
		Next:      next,
		ExpiresAt: a.now().Add(googleOAuthLifetime).Unix(),
	})
	if err != nil {
		apiError(w, err)
		return
	}
	sealed := a.google.cookieAEAD.Seal(nil, nil, payload, nil)
	http.SetCookie(w, &http.Cookie{
		Name:     googleOAuthCookie,
		Value:    base64.RawURLEncoding.EncodeToString(sealed),
		Path:     "/",
		Secure:   true,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(googleOAuthLifetime.Seconds()),
	})
	authURL := a.google.oauth.AuthCodeURL(
		state,
		oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "select_account"),
	)
	http.Redirect(w, r, authURL, http.StatusFound)
}

func (a *sessionAuth) handleGoogleCallback(w http.ResponseWriter, r *http.Request) {
	if a.google == nil {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	clearGoogleOAuthCookie(w)

	if errParam := r.URL.Query().Get("error"); errParam != "" {
		if errParam == "access_denied" {
			http.Redirect(w, r, googleErrorRedirect("cancelled"), http.StatusFound)
			return
		}
		http.Redirect(w, r, googleErrorRedirect("failed"), http.StatusFound)
		return
	}

	cookie, err := r.Cookie(googleOAuthCookie)
	if err != nil {
		http.Redirect(w, r, googleErrorRedirect("state"), http.StatusFound)
		return
	}
	raw, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil {
		http.Redirect(w, r, googleErrorRedirect("state"), http.StatusFound)
		return
	}
	plain, err := a.google.cookieAEAD.Open(nil, nil, raw, nil)
	if err != nil {
		http.Redirect(w, r, googleErrorRedirect("state"), http.StatusFound)
		return
	}
	var saved googleOAuthState
	if err := json.Unmarshal(plain, &saved); err != nil {
		http.Redirect(w, r, googleErrorRedirect("state"), http.StatusFound)
		return
	}
	now := a.now()
	queryState := r.URL.Query().Get("state")
	code := r.URL.Query().Get("code")
	if saved.State == "" || saved.Verifier == "" || code == "" ||
		now.Unix() > saved.ExpiresAt ||
		subtle.ConstantTimeCompare([]byte(saved.State), []byte(queryState)) != 1 {
		http.Redirect(w, r, googleErrorRedirect("state"), http.StatusFound)
		return
	}

	email, err := a.exchangeGoogleEmail(r.Context(), code, saved.Verifier)
	if err != nil {
		log.Printf("google oauth exchange failed: %v", err)
		http.Redirect(w, r, googleErrorRedirect("failed"), http.StatusFound)
		return
	}
	if email == "" {
		http.Redirect(w, r, googleErrorRedirect("unverified_email"), http.StatusFound)
		return
	}

	token := randomToken()
	expires := now.Add(sessionLifetime)
	if a.db != nil {
		ok, err := a.db.CompleteVerifiedEmailLogin(
			r.Context(), email, randomToken()[:32], a.hash(token),
			now, expires, a.invites, a.isAdmin,
		)
		if errors.Is(err, storage.ErrSessionLimit) {
			http.Redirect(w, r, googleErrorRedirect("session_limit"), http.StatusFound)
			return
		}
		if err != nil {
			log.Printf("google login database error: %v", err)
			http.Redirect(w, r, googleErrorRedirect("failed"), http.StatusFound)
			return
		}
		if !ok {
			if a.invites {
				if err := a.db.RecordAccessRequest(r.Context(), email, "google", now); err != nil {
					log.Printf("record google access request failed: %v", err)
				}
				http.Redirect(w, r, googleInviteRequiredRedirect(email), http.StatusFound)
				return
			}
			http.Redirect(w, r, googleErrorRedirect("no_access"), http.StatusFound)
			return
		}
	} else {
		if err := a.completeFileGoogleLogin(email, token, now, expires); err != nil {
			switch {
			case errors.Is(err, errGoogleNoAccess):
				http.Redirect(w, r, googleErrorRedirect("no_access"), http.StatusFound)
			case errors.Is(err, storage.ErrSessionLimit):
				http.Redirect(w, r, googleErrorRedirect("session_limit"), http.StatusFound)
			default:
				http.Redirect(w, r, googleErrorRedirect("failed"), http.StatusFound)
			}
			return
		}
	}

	setSessionCookie(w, token, expires)
	http.Redirect(w, r, sanitizeGoogleNext(saved.Next), http.StatusFound)
}

var errGoogleNoAccess = errors.New("google account has no access")

func (a *sessionAuth) completeFileGoogleLogin(email, token string, now, expires time.Time) error {
	if !strings.EqualFold(email, a.email) {
		return errGoogleNoAccess
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for k, t := range a.state.Sessions {
		if !t.After(now) {
			delete(a.state.Sessions, k)
		}
	}
	if len(a.state.Sessions) >= 100 {
		return storage.ErrSessionLimit
	}
	a.state.Sessions[a.hash(token)] = expires
	if err := a.save(); err != nil {
		delete(a.state.Sessions, a.hash(token))
		return err
	}
	return nil
}

func (a *sessionAuth) exchangeGoogleEmail(ctx context.Context, code, verifier string) (string, error) {
	oauthCtx := context.WithValue(ctx, oauth2.HTTPClient, a.google.httpClient)
	tok, err := a.google.oauth.Exchange(oauthCtx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.google.userInfoURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	resp, err := a.google.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer func() {
		if err := resp.Body.Close(); err != nil {
			log.Printf("close google userinfo response: %v", err)
		}
	}()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("google userinfo HTTP %d", resp.StatusCode)
	}
	var info googleUserInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, googleUserInfoMaxLen)).Decode(&info); err != nil {
		return "", err
	}
	if !info.EmailVerified {
		return "", nil
	}
	return a.loginEmail(info.Email), nil
}
