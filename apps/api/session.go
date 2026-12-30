package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"universe-api/internal/storage"
)

const (
	sessionCookie        = "__Host-universe"
	sessionLifetime      = 30 * 24 * time.Hour
	sessionContextHeader = "X-Universe-Session"
)

type sessionStatus struct {
	Authenticated bool   `json:"authenticated"`
	UserID        string `json:"userId,omitempty"`
	Email         string `json:"email,omitempty"`
	Context       string `json:"context,omitempty"`
	LegacyOwner   bool   `json:"legacyOwner,omitempty"`
	Admin         bool   `json:"admin,omitempty"`
	CanInvite     bool   `json:"canInvite,omitempty"`
	GoogleEnabled bool   `json:"googleEnabled,omitempty"`
}

type sessionAuth struct {
	mu                       sync.Mutex
	deliveryMu               sync.Mutex
	deliveryClosed           bool
	deliveries               sync.WaitGroup
	path, email, origin, key string
	state                    storage.AuthState
	db                       *storage.Universe
	ownerID                  string
	adminEmails              map[string]struct{}
	invites                  bool
	now                      func() time.Time
	send                     func(context.Context, string, string) error
	emailChallenge           cipher.AEAD
	google                   *googleAuth
}

func (a *sessionAuth) beginDelivery() bool {
	a.deliveryMu.Lock()
	defer a.deliveryMu.Unlock()
	if a.deliveryClosed {
		return false
	}
	a.deliveries.Add(1)
	return true
}

func (a *sessionAuth) drainDeliveries() {
	a.deliveryMu.Lock()
	a.deliveryClosed = true
	a.deliveryMu.Unlock()
	a.deliveries.Wait()
}

func newSessionAuth(path, email, origin, key, resendKey, from string) (*sessionAuth, error) {
	if email == "" || !strings.HasPrefix(origin, "https://") || len(key) < 32 || resendKey == "" || from == "" {
		return nil, errors.New("incomplete email authentication configuration")
	}
	a := &sessionAuth{path: path, email: strings.ToLower(email), origin: origin, key: key, now: time.Now}
	challengeKey := hmac.New(sha256.New, []byte(key))
	_, _ = challengeKey.Write([]byte("universe:email-challenge"))
	block, err := aes.NewCipher(challengeKey.Sum(nil))
	if err != nil {
		return nil, err
	}
	a.emailChallenge, err = cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	a.state.Sessions = map[string]time.Time{}
	data, err := os.ReadFile(path)
	if path != "" && err == nil {
		if err = json.Unmarshal(data, &a.state); err != nil {
			return nil, err
		}
	} else if path != "" && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if a.state.Sessions == nil {
		a.state.Sessions = map[string]time.Time{}
	}
	a.send = func(ctx context.Context, email, code string) error {
		html, err := renderLoginEmail(code)
		if err != nil {
			return err
		}
		body, err := json.Marshal(map[string]any{"from": from, "to": []string{email}, "subject": "Код входа в Universe", "html": html, "text": "Код входа: " + code + "\n\nДействует 10 минут. Если вы не запрашивали вход, проигнорируйте письмо."})
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+resendKey)
		req.Header.Set("Content-Type", "application/json")
		resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)
		if err != nil {
			return err
		}
		defer func() {
			if err := resp.Body.Close(); err != nil {
				log.Printf("close email response: %v", err)
			}
		}()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return fmt.Errorf("email provider HTTP %d", resp.StatusCode)
		}
		return nil
	}
	return a, nil
}

func (a *sessionAuth) hash(s string) string {
	h := hmac.New(sha256.New, []byte(a.key))
	_, _ = h.Write([]byte(s))
	return hex.EncodeToString(h.Sum(nil))
}

func (a *sessionAuth) useDatabase(ctx context.Context, db *storage.Universe) error {
	id, err := db.BindLegacyOwner(ctx, a.email)
	if err != nil {
		return err
	}
	a.db, a.ownerID = db, id
	return nil
}

func randomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic("secure random unavailable")
	}
	return hex.EncodeToString(b)
}

func (a *sessionAuth) save() error {
	data, err := json.Marshal(a.state)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(a.path), 0o700); err != nil {
		return err
	}
	if err = os.WriteFile(a.path+".tmp", data, 0o600); err != nil {
		return err
	}
	return os.Rename(a.path+".tmp", a.path)
}

func (a *sessionAuth) token(r *http.Request) string {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		return strings.TrimPrefix(h, "Bearer ")
	} else if h != "" {
		return ""
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		return c.Value
	}
	return ""
}

func (a *sessionAuth) valid(r *http.Request) (bool, error) {
	if a.db != nil {
		id, err := a.sessionUserID(r)
		return id != "" && id == a.ownerID, err
	}
	t := a.token(r)
	if t == "" || strings.HasPrefix(t, agentPrefix) {
		return false, nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.state.Sessions[a.hash(t)].After(a.now()), nil
}

func (a *sessionAuth) sessionUserID(r *http.Request) (string, error) {
	account, err := a.sessionAccount(r)
	return account.UserID, err
}

func (a *sessionAuth) sessionAccount(r *http.Request) (storage.SessionAccount, error) {
	t := a.token(r)
	if t == "" || strings.HasPrefix(t, agentPrefix) {
		return storage.SessionAccount{}, nil
	}
	return a.db.SessionAccount(r.Context(), a.hash(t), a.now())
}

func (a *sessionAuth) sessionContext(token string) string {
	return a.hash("universe session context v1\x00" + token)
}

func (a *sessionAuth) matchesSessionContext(r *http.Request) bool {
	headers := r.Header.Values(sessionContextHeader)
	if len(headers) == 0 && strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		return true
	}
	return len(headers) == 1 && hmac.Equal([]byte(headers[0]), []byte(a.sessionContext(a.token(r))))
}

func (a *sessionAuth) sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	return (origin == "" || origin == a.origin) && r.Header.Get("Sec-Fetch-Site") != "cross-site"
}

func (a *sessionAuth) guard(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		authenticated, err := a.valid(r)
		if err != nil {
			apiError(w, err)
			return
		}
		if !authenticated {
			http.Error(w, "Нужен вход", http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !a.sameOrigin(r) {
			http.Error(w, "Forbidden origin", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") && r.Header.Get("Origin") != a.origin {
			http.Error(w, "Origin required", http.StatusForbidden)
			return
		}
		h(w, r)
	}
}

func (a *sessionAuth) handle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch r.URL.Path {
	case "/api/login/google/start":
		a.handleGoogleStart(w, r)
		return
	case "/api/login/google/callback":
		a.handleGoogleCallback(w, r)
		return
	}
	if r.URL.Path == "/api/login/session" && r.Method == http.MethodGet {
		if a.db != nil {
			account, err := a.sessionAccount(r)
			if err != nil {
				apiError(w, err)
				return
			}
			status := sessionStatus{
				Authenticated: account.UserID != "", UserID: account.UserID,
				Email: account.Email, LegacyOwner: account.UserID != "" && account.UserID == a.ownerID,
				GoogleEnabled: a.google != nil,
			}
			if status.Authenticated {
				status.Admin = a.isAdmin(account.Email)
				status.CanInvite = status.Admin && a.invites
				status.Context = a.sessionContext(a.token(r))
			}
			writeJSON(w, status)
			return
		}
		authenticated, err := a.valid(r)
		if err != nil {
			apiError(w, err)
			return
		}
		status := sessionStatus{Authenticated: authenticated, GoogleEnabled: a.google != nil}
		if authenticated {
			status.Email = a.email
			status.Context = a.sessionContext(a.token(r))
		}
		writeJSON(w, status)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !a.sameOrigin(r) || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		http.Error(w, "Forbidden request", http.StatusForbidden)
		return
	}
	var body loginBody
	dec := json.NewDecoder(limitRequestBody(w, r.Body, 2048))
	if err := dec.Decode(&body); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	if a.db != nil {
		a.handleDatabaseLogin(w, r, body)
		return
	}
	a.handleFileLogin(w, r, body)
}

func createLoginCode() (string, string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", "", err
	}
	return randomToken(), fmt.Sprintf("%06d", n.Int64()), nil
}

func setSessionCookie(w http.ResponseWriter, token string, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionLifetime.Seconds()), Expires: expires})
}

func writeSession(w http.ResponseWriter, token string, expires time.Time) {
	setSessionCookie(w, token, expires)
	writeJSON(w, map[string]string{"token": token, "expires": expires.Format(time.RFC3339)})
}

func clearSession(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	writeJSON(w, map[string]bool{"ok": true})
}

func (a *sessionAuth) handleFileLogin(w http.ResponseWriter, r *http.Request, body loginBody) {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	switch r.URL.Path {
	case "/api/login/request":
		if strings.ToLower(strings.TrimSpace(body.Email)) != a.email {
			http.Error(w, "Вход для этой почты недоступен", http.StatusForbidden)
			return
		}
		sends := []time.Time{}
		for _, t := range a.state.Sends {
			if now.Sub(t) < time.Hour {
				sends = append(sends, t)
			}
		}
		if len(sends) >= 10 || (len(sends) > 0 && now.Sub(sends[len(sends)-1]) < time.Minute) {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Подожди перед повторной отправкой", http.StatusTooManyRequests)
			return
		}
		id, code, err := createLoginCode()
		if err != nil {
			http.Error(w, "Не удалось создать код", http.StatusInternalServerError)
			return
		}
		a.state.Sends = append(sends, now)
		a.state.Challenge = storage.LoginChallenge{ID: id, Hash: a.hash(id + ":" + code), Expires: now.Add(10 * time.Minute)}
		if err := a.save(); err != nil {
			a.state.Challenge = storage.LoginChallenge{}
			http.Error(w, "Не удалось сохранить код", http.StatusInternalServerError)
			return
		}
		if err := a.send(r.Context(), a.email, code); err != nil {
			a.state.Challenge = storage.LoginChallenge{}
			w.Header().Set("Retry-After", "60")
			w.Header().Set("X-Universe-Email-Delivery", "delivery_rejected")
			http.Error(w, "Не удалось отправить письмо. Попробуйте ещё раз после паузы.", http.StatusBadGateway)
			return
		}
		elapsed := a.now().Sub(now)
		writeJSON(w, map[string]any{
			"challenge":          id,
			"resendAfterSeconds": (time.Minute - elapsed).Seconds(),
			"expiresInSeconds":   (10*time.Minute - elapsed).Seconds(),
		})
	case "/api/login/verify":
		c := &a.state.Challenge
		if c.ID == "" || c.ID != body.Challenge || !c.Expires.After(now) || c.Attempts >= 5 {
			http.Error(w, "Код недействителен. Запроси новый.", http.StatusUnauthorized)
			return
		}
		c.Attempts++
		valid := hmac.Equal([]byte(c.Hash), []byte(a.hash(c.ID+":"+body.Code)))
		if !valid {
			if err := a.save(); err != nil {
				c.Attempts = 5
			}
			http.Error(w, "Неверный код", http.StatusUnauthorized)
			return
		}
		a.state.Challenge = storage.LoginChallenge{}
		for k, t := range a.state.Sessions {
			if !t.After(now) {
				delete(a.state.Sessions, k)
			}
		}
		if len(a.state.Sessions) >= 100 {
			http.Error(w, "Слишком много сессий. Выйди на другом устройстве.", http.StatusConflict)
			return
		}
		token := randomToken()
		expires := now.Add(sessionLifetime)
		a.state.Sessions[a.hash(token)] = expires
		if err := a.save(); err != nil {
			delete(a.state.Sessions, a.hash(token))
			http.Error(w, "Не удалось сохранить сессию", http.StatusInternalServerError)
			return
		}
		writeSession(w, token, expires)
	case "/api/login/logout", "/api/login/logout-all":
		hash := a.hash(a.token(r))
		if !a.state.Sessions[hash].After(now) {
			http.Error(w, "Нужен вход", http.StatusUnauthorized)
			return
		}
		old := a.state.Sessions
		next := map[string]time.Time{}
		if r.URL.Path == "/api/login/logout" {
			for k, t := range old {
				if k != hash {
					next[k] = t
				}
			}
		}
		a.state.Sessions = next
		if err := a.save(); err != nil {
			a.state.Sessions = old
			http.Error(w, "Не удалось завершить сессию", http.StatusInternalServerError)
			return
		}
		clearSession(w)
	default:
		http.NotFound(w, r)
	}
}
