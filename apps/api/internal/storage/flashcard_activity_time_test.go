package storage

import (
	"errors"
	"testing"
	"time"
)

func TestFlashcardActivityTime(t *testing.T) {
	received := time.Date(2026, 6, 2, 0, 0, 1, 0, time.UTC)
	deviceSent := received.Add(3*time.Hour - 1500*time.Millisecond)
	for _, tt := range []struct {
		name      string
		age       time.Duration
		uncertain bool
		fallback  bool
	}{
		{name: "constant skew and delivery spans midnight", age: 500 * time.Millisecond},
		{name: "previous calendar date", age: 2 * time.Second},
		{name: "at 72 hours", age: 72 * time.Hour},
		{name: "over 72 hours", age: 72*time.Hour + time.Millisecond, fallback: true},
		{name: "future mark", age: -time.Millisecond, fallback: true},
		{name: "detected forward jump", age: time.Hour, uncertain: true, fallback: true},
		{name: "detected backward jump", age: time.Minute, uncertain: true, fallback: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, fallback := flashcardActivityTime(received, deviceSent, deviceSent.Add(-tt.age), tt.uncertain)
			want := received.Add(-tt.age)
			if tt.fallback {
				want = received
			}
			if !got.Equal(want) || fallback != tt.fallback {
				t.Fatalf("got (%v, %t), want (%v, %t)", got, fallback, want, tt.fallback)
			}
		})
	}
	t.Run("missing mark", func(t *testing.T) {
		got, fallback := flashcardActivityTime(received, deviceSent, time.Time{}, false)
		if !got.Equal(received) || !fallback {
			t.Fatalf("got (%v, %t), want (%v, true)", got, fallback, received)
		}
	})
}

func TestNextFlashcardActivityDay(t *testing.T) {
	for _, tt := range []struct {
		zone, now, want string
	}{
		{"UTC", "2026-06-01T12:00:00Z", "2026-06-02T00:00:00Z"},
		{"Europe/Berlin", "2026-03-28T23:00:00Z", "2026-03-29T22:00:00Z"},
		{"Europe/Berlin", "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z"},
		{"Europe/Berlin", "2040-12-31T12:00:00Z", "2040-12-31T23:00:00Z"},
		{"America/Sao_Paulo", "2018-11-04T01:30:00Z", "2018-11-04T03:00:00Z"},
		{"Pacific/Apia", "2011-12-30T08:00:00Z", "2011-12-30T10:00:00Z"},
	} {
		t.Run(tt.zone+" "+tt.now, func(t *testing.T) {
			location, err := flashcardActivityLocation(tt.zone)
			if err != nil {
				t.Fatal(err)
			}
			now, err := time.Parse(time.RFC3339, tt.now)
			if err != nil {
				t.Fatal(err)
			}
			got := nextFlashcardActivityDay(now, location).Format(time.RFC3339)
			if got != tt.want {
				t.Fatalf("got %s, want %s", got, tt.want)
			}
		})
	}
}

func TestFlashcardActivityLocationRejectsInvalidZone(t *testing.T) {
	for _, zone := range []string{"", "Local", "Unknown/Zone"} {
		if _, err := flashcardActivityLocation(zone); !errors.Is(err, ErrInvalid) {
			t.Errorf("zone %q: got %v, want ErrInvalid", zone, err)
		}
	}
}
