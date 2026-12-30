package main

import (
	"bytes"
	"embed"
	"html/template"
	"net/http"
)

//go:embed login/*.html login/*.css login/*.js login/login-orbit.webp
var loginFiles embed.FS

var loginHTML = func() []byte {
	page := template.Must(template.ParseFS(loginFiles, "login/*.html"))
	var html bytes.Buffer
	if err := page.ExecuteTemplate(&html, "index.html", nil); err != nil {
		panic(err)
	}
	return html.Bytes()
}()

func loginPage(w http.ResponseWriter, r *http.Request) {
	serveLogin(w, r, "login/index.html", "text/html; charset=utf-8")
}

func loginScript(w http.ResponseWriter, r *http.Request) {
	serveLogin(w, r, "login/login.js", "application/javascript; charset=utf-8")
}

func serveLogin(w http.ResponseWriter, r *http.Request, path, contentType string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
	data := loginHTML
	var err error
	if path != "login/index.html" {
		data, err = loginFiles.ReadFile(path)
	}
	if err != nil {
		http.Error(w, "Unavailable", http.StatusInternalServerError)
		return
	}
	if r.Method != http.MethodHead {
		if _, err := w.Write(data); err != nil {
			return
		}
	}
}
