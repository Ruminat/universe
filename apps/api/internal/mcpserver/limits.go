package mcpserver

import (
	"sync"
	"time"
	"unicode"

	"golang.org/x/time/rate"
)

type principalLimit struct {
	last time.Time
	rate *rate.Limiter
}

type principalLimits struct {
	mu     sync.Mutex
	limits map[string]principalLimit
}

func (l *principalLimits) allow(id string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.limits == nil {
		l.limits = map[string]principalLimit{}
	}
	entry, exists := l.limits[id]
	if !exists && len(l.limits) >= 512 {
		for principal, old := range l.limits {
			if now.Sub(old.last) > time.Minute {
				delete(l.limits, principal)
			}
		}
		if len(l.limits) >= 512 {
			return false
		}
	}
	if !exists {
		entry.rate = rate.NewLimiter(rate.Every(2*time.Second), 12)
	}
	entry.last = now
	l.limits[id] = entry
	return entry.rate.AllowN(now, 1)
}

func validID(value string) bool {
	if value == "" || value == "." || value == ".." || len(value) > 200 {
		return false
	}
	for _, c := range value {
		if unicode.IsControl(c) || unicode.IsSpace(c) || c == '/' || c == '\\' || c == '%' || c == '?' || c == '#' {
			return false
		}
	}
	return true
}
