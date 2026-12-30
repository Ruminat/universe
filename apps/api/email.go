package main

import (
	"bytes"
	_ "embed"
	"html/template"
)

//go:embed email/login.html
var loginEmailHTML string

var loginEmailTemplate = template.Must(template.New("login-email").Parse(loginEmailHTML))

func renderLoginEmail(code string) (string, error) {
	var output bytes.Buffer
	err := loginEmailTemplate.Execute(&output, struct{ Code string }{Code: code})
	return output.String(), err
}
