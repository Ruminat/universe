package storage

import (
	"time"

	_ "time/tzdata"
)

const flashcardActivityOfflineWindow = 72 * time.Hour

func flashcardActivityTime(receivedAt, sentAt, answeredAt time.Time, clockUncertain bool) (occurredAt time.Time, datedBySync bool) {
	if clockUncertain || sentAt.IsZero() || answeredAt.IsZero() {
		return receivedAt, true
	}
	age := sentAt.Sub(answeredAt)
	if age < 0 || age > flashcardActivityOfflineWindow {
		return receivedAt, true
	}
	return receivedAt.Add(-age), false
}

func flashcardActivityLocation(zone string) (*time.Location, error) {
	if zone == "" || zone == "Local" {
		return nil, ErrInvalid
	}
	location, err := time.LoadLocation(zone)
	if err != nil {
		return nil, ErrInvalid
	}
	return location, nil
}

func nextFlashcardActivityDay(now time.Time, location *time.Location) time.Time {
	local := now.In(location)
	year, month, day := local.Date()
	midnight := time.Date(year, month, day+1, 0, 0, 0, 0, time.UTC)
	for {
		_, offset := local.Zone()
		candidate := midnight.Add(-time.Duration(offset) * time.Second)
		_, transition := local.ZoneBounds()
		if !transition.After(local) || transition.After(candidate) {
			return candidate
		}
		// Midnight can be skipped or repeated when the zone changes offset.
		local = transition.In(location)
		y, m, d := local.Date()
		if y != year || m != month || d != day {
			return transition.UTC()
		}
	}
}
