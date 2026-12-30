package main

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"universe-api/internal/storage"
)

func (a *sessionAuth) configureAdmins(config string) error {
	emails := make(map[string]struct{})
	if strings.TrimSpace(config) != "" {
		for _, raw := range strings.Split(config, ",") {
			email := a.loginEmail(raw)
			if email == "" {
				return errors.New("invalid email in UNIVERSE_ADMIN_EMAILS")
			}
			emails[email] = struct{}{}
		}
	}
	a.adminEmails = emails
	return nil
}

func (a *sessionAuth) isAdmin(email string) bool {
	_, ok := a.adminEmails[email]
	return ok
}

func (a *sessionAuth) adminAndOwnerEmails() []string {
	excluded := make([]string, 0, len(a.adminEmails)+1)
	for email := range a.adminEmails {
		excluded = append(excluded, email)
	}
	if a.email != "" {
		excluded = append(excluded, a.email)
	}
	return excluded
}

func (a *universeAPI) loginAllowlist(w http.ResponseWriter, r *http.Request) {
	if !a.sessions.isAdmin(principal(r).email) {
		apiStatus(w, http.StatusForbidden)
		return
	}
	list, err := a.db.LoginAllowlist(r.Context(), a.sessions.now())
	if err != nil {
		apiError(w, err)
		return
	}
	list = slices.DeleteFunc(list, func(entry storage.LoginAccess) bool {
		return a.sessions.isAdmin(entry.Email) || strings.EqualFold(entry.Email, a.sessions.email)
	})
	writeJSON(w, list)
}

func (a *universeAPI) revokeEmailAccess(w http.ResponseWriter, r *http.Request) {
	if !a.sessions.isAdmin(principal(r).email) {
		apiStatus(w, http.StatusForbidden)
		return
	}
	var body struct {
		Email string `json:"email"`
	}
	if err := decodeBody(w, r, 2048, &body, true); err != nil {
		apiError(w, err)
		return
	}
	email := a.sessions.loginEmail(body.Email)
	if email == "" {
		apiError(w, storage.ErrInvalid)
		return
	}
	if a.sessions.isAdmin(email) || email == a.sessions.email {
		apiStatus(w, http.StatusForbidden)
		return
	}
	if err := a.db.RevokeEmailAccess(r.Context(), email, a.sessions.now()); err != nil {
		apiError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *universeAPI) accessRequests(w http.ResponseWriter, r *http.Request) {
	if !a.sessions.isAdmin(principal(r).email) {
		apiStatus(w, http.StatusForbidden)
		return
	}
	params := r.URL.Query()
	query := strings.TrimSpace(params.Get("q"))
	limit, err1 := boundedNumber(params.Get("limit"), 10, 1, 50)
	offset, err2 := boundedNumber(params.Get("offset"), 0, 0, 100000)
	if len(query) > 254 || err1 != nil || err2 != nil {
		apiError(w, storage.ErrInvalid)
		return
	}
	page, err := a.db.ListAccessRequests(r.Context(), query, int(limit), int(offset), a.sessions.adminAndOwnerEmails())
	if err != nil {
		apiError(w, err)
		return
	}
	writeJSON(w, page)
}

func (a *universeAPI) dismissAccessRequest(w http.ResponseWriter, r *http.Request) {
	if !a.sessions.isAdmin(principal(r).email) {
		apiStatus(w, http.StatusForbidden)
		return
	}
	var body struct {
		Email string `json:"email"`
	}
	if err := decodeBody(w, r, 2048, &body, true); err != nil {
		apiError(w, err)
		return
	}
	email := a.sessions.loginEmail(body.Email)
	if email == "" {
		apiError(w, storage.ErrInvalid)
		return
	}
	if err := a.db.DeleteAccessRequest(r.Context(), email); err != nil {
		apiError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
