package main

import (
	"context"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"universe-api/internal/storage"
)

const (
	inviteLifetime         = 7 * 24 * time.Hour
	emailChallengePrefix   = "v1."
	emailChallengeIDLength = 64
	invalidEmailCode       = "Код не принят. Проверьте цифры или запросите новый, если код истёк или уже использован."
	loginRequestTimeout    = 9 * time.Second
	emailReservationMax    = 3 * time.Second
)

type loginBody struct {
	Email     string `json:"email"`
	Challenge string `json:"challenge"`
	Code      string `json:"code"`
}

func (a *sessionAuth) loginEmail(raw string) string {
	value := strings.TrimSpace(raw)
	if len(value) > 254 {
		return ""
	}
	if strings.EqualFold(value, a.email) {
		return a.email
	}
	local, domain, ok := strings.Cut(value, "@")
	if !ok || strings.ContainsAny(value, "\\\"") || strings.Contains(domain, "@") || len(local) > 64 {
		return ""
	}
	for _, ch := range value {
		if ch < 33 || ch > 126 {
			return ""
		}
	}
	address, err := mail.ParseAddress(value)
	if err != nil || address.Address != value || address.Name != "" ||
		strings.Trim(domain, ".") != domain || strings.ContainsAny(domain, "[]") {
		return ""
	}
	return local + "@" + strings.ToLower(domain)
}

func (a *sessionAuth) handleDatabaseLogin(w http.ResponseWriter, r *http.Request, body loginBody) {
	switch r.URL.Path {
	case "/api/login/request":
		a.requestDatabaseCode(w, r, body.Email)
	case "/api/login/verify":
		a.verifyDatabaseCode(w, r, body.Challenge, body.Code)
	case "/api/login/invite":
		a.inviteEmail(w, r, body.Email)
	case "/api/login/logout", "/api/login/logout-all":
		if a.token(r) == "" || !a.matchesSessionContext(r) {
			http.Error(w, "Нужен вход", http.StatusUnauthorized)
			return
		}
		revoked, err := a.db.RevokeSessions(r.Context(), a.hash(a.token(r)), a.now(), r.URL.Path == "/api/login/logout-all")
		if err != nil {
			apiError(w, err)
			return
		}
		if !revoked {
			http.Error(w, "Нужен вход", http.StatusUnauthorized)
			return
		}
		clearSession(w)
	default:
		http.NotFound(w, r)
	}
}

func (a *sessionAuth) requestDatabaseCode(w http.ResponseWriter, r *http.Request, rawEmail string) {
	email := a.loginEmail(rawEmail)
	if email == "" {
		http.Error(w, "Проверь адрес почты", http.StatusBadRequest)
		return
	}
	if !a.beginDelivery() {
		w.Header().Set("Retry-After", "1")
		apiStatus(w, http.StatusServiceUnavailable)
		return
	}
	sending := false
	defer func() {
		if !sending {
			a.deliveries.Done()
		}
	}()
	id, code, err := createLoginCode()
	if err != nil {
		apiError(w, err)
		return
	}
	now := a.now()
	challenge := storage.LoginChallenge{ID: id, Hash: a.hash(id + ":" + code), Expires: now.Add(10 * time.Minute)}
	reservation, cancel := context.WithTimeout(r.Context(), emailReservationMax)
	result, err := a.db.BeginEmailLogin(reservation, email, challenge, now, a.invites, a.isAdmin(email))
	cancel()
	if err != nil {
		apiError(w, err)
		return
	}
	if result.Started {
		sending = true
		// The public response is identical regardless of the delivery outcome.
		// Once reserved, the code remains usable if the provider accepted it.
		completion := context.WithoutCancel(r.Context())
		go func() {
			defer a.deliveries.Done()
			delivery, cancel := context.WithTimeout(completion, 7*time.Second)
			defer cancel()
			if err := a.send(delivery, email, code); err != nil {
				log.Print("Universe email delivery could not be confirmed")
			}
		}()
	}
	opaque := a.emailChallenge.Seal(nil, nil, []byte(result.ChallengeID), nil)
	writeJSON(w, map[string]any{
		"challenge":          emailChallengePrefix + base64.RawURLEncoding.EncodeToString(opaque),
		"resendAfterSeconds": 60,
		"expiresInSeconds":   challenge.Expires.Sub(now).Seconds(),
	})
}

func (a *sessionAuth) verifyDatabaseCode(w http.ResponseWriter, r *http.Request, challenge, code string) {
	if encoded, ok := strings.CutPrefix(challenge, emailChallengePrefix); ok {
		opaque, err := base64.RawURLEncoding.DecodeString(encoded)
		if err != nil || len(opaque) != emailChallengeIDLength+a.emailChallenge.Overhead() {
			http.Error(w, invalidEmailCode, http.StatusUnauthorized)
			return
		}
		id, err := a.emailChallenge.Open(nil, nil, opaque, nil)
		if err != nil {
			http.Error(w, invalidEmailCode, http.StatusUnauthorized)
			return
		}
		challenge = string(id)
	}
	now := a.now()
	token := randomToken()
	expires := now.Add(sessionLifetime)
	result, err := a.db.VerifyEmailLogin(r.Context(), challenge, a.hash(challenge+":"+code),
		randomToken()[:32], a.hash(token), now, expires, a.invites, a.isAdmin)
	if errors.Is(err, storage.ErrSessionLimit) {
		http.Error(w, "Слишком много сессий. Выйди на другом устройстве.", http.StatusConflict)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	if result.InviteRequired {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(w, map[string]any{
			"inviteRequired": true,
			"email":          result.Email,
		})
		return
	}
	if !result.Verified {
		http.Error(w, invalidEmailCode, http.StatusUnauthorized)
		return
	}
	writeSession(w, token, expires)
}

func (a *sessionAuth) inviteEmail(w http.ResponseWriter, r *http.Request, rawEmail string) {
	if !a.invites {
		http.NotFound(w, r)
		return
	}
	account, err := a.sessionAccount(r)
	if err != nil {
		apiError(w, err)
		return
	}
	if account.UserID == "" || !a.matchesSessionContext(r) {
		http.Error(w, "Нужен вход", http.StatusUnauthorized)
		return
	}
	if !a.isAdmin(account.Email) {
		http.Error(w, "Приглашать может администратор", http.StatusForbidden)
		return
	}
	if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") && r.Header.Get("Origin") != a.origin {
		http.Error(w, "Origin required", http.StatusForbidden)
		return
	}
	email := a.loginEmail(rawEmail)
	if email == "" {
		http.Error(w, "Проверь адрес почты", http.StatusBadRequest)
		return
	}
	if a.isAdmin(email) {
		http.Error(w, "У этой почты уже есть доступ", http.StatusConflict)
		return
	}
	now := a.now()
	expires, err := a.db.InviteEmail(r.Context(), email, now, now.Add(inviteLifetime))
	if errors.Is(err, storage.ErrConflict) {
		http.Error(w, "У этой почты уже есть аккаунт", http.StatusConflict)
		return
	}
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, map[string]string{"expires": expires.Format(time.RFC3339)})
}
