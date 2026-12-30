package statekey

import "unicode"

const (
	MaxBytes = 200
	MaxCount = 2000
)

// Valid: буквы (в т.ч. кириллица), цифры, пробел и ._:-
// — как у существующих Fold, поездок и групп сейфа.
// Без <>; JSON и так экранирует их в \u003c, но ключ режем заранее:
// SSI вставляет ответ /api/state в <script id="fold-state">.
func Valid(k string) bool {
	if k == "" || len(k) > MaxBytes {
		return false
	}
	for _, r := range k {
		switch {
		case unicode.IsLetter(r), unicode.IsDigit(r):
		case r == '.' || r == '_' || r == ':' || r == '-' || r == ' ':
		default:
			return false
		}
	}
	return true
}
