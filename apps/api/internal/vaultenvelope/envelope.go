// Package vaultenvelope preserves the server's UVLT1 encryption envelope.
package vaultenvelope

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strings"
)

const MaxBlob = 256 << 10

var magic = []byte("UVLT1")

type Document struct {
	Rev        int64       `json:"rev"`
	Blob       string      `json:"blob"`
	Appearance *Appearance `json:"appearance,omitempty"`
}

type Appearance struct {
	Name  string `json:"name,omitempty"`
	Icon  string `json:"icon,omitempty"`
	Color string `json:"color,omitempty"`
}

func Open(aead cipher.AEAD, raw []byte) (Document, error) {
	var doc Document
	n := len(magic) + aead.NonceSize()
	if len(raw) < n || !bytes.Equal(raw[:len(magic)], magic) {
		return doc, errors.New("файл сейфа повреждён")
	}
	plain, err := aead.Open(nil, raw[len(magic):n], raw[n:], magic)
	if err != nil {
		return doc, errors.New("файл сейфа не расшифровывается этим ключом")
	}
	err = json.Unmarshal(plain, &doc)
	return doc, err
}

func Seal(aead cipher.AEAD, doc Document) ([]byte, error) {
	plain, err := json.Marshal(doc)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	out := append(append([]byte{}, magic...), nonce...)
	return aead.Seal(out, nonce, plain, magic), nil
}

// ReadKey reads the existing server wrapping key.
func ReadKey(path string) (cipher.AEAD, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	key, err := hex.DecodeString(strings.TrimSpace(string(data)))
	if err != nil || len(key) != 32 {
		return nil, errors.New("ключ сейфа должен быть 64 hex-символа (32 байта)")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
