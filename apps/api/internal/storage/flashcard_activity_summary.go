package storage

import (
	"slices"
	"strconv"
	"strings"
	"time"
)

var (
	flashcardStreakThresholds = []int{1, 2, 3, 7, 14, 21, 30, 60, 100, 180, 365}
	flashcardVolumeThresholds = []int{5, 10, 25, 50, 100, 200, 500}
	flashcardTotalThresholds  = []int{100, 500, 1000}
)

const flashcardRecordMinimum = 5

type flashcardActivityDayRow struct {
	Date      string
	Answers   int
	Unique    int
	Practice  int
	FirstSeen int
}

type flashcardActivityBestDay struct {
	Date   string `json:"date"`
	Unique int    `json:"unique"`
}

type flashcardActivityAchievement struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Threshold *int   `json:"threshold"`
	Date      string `json:"date"`
}

type flashcardActivityNext struct {
	Streak *int `json:"streak"`
	Volume *int `json:"volume"`
	Total  *int `json:"total"`
}

type flashcardActivitySummary struct {
	CurrentStreak  int                            `json:"currentStreak"`
	BestStreak     int                            `json:"bestStreak"`
	BestDay        *flashcardActivityBestDay      `json:"bestDay"`
	LifetimeUnique int                            `json:"lifetimeUnique"`
	Next           flashcardActivityNext          `json:"next"`
	Achievements   []flashcardActivityAchievement `json:"achievements"`
	// Earned keeps repeatable milestones for comparison between round snapshots.
	Earned []flashcardActivityAchievement `json:"-"`
}

// Rows contain one aggregate per active local date. FirstSeen counts the IDs
// whose earliest active answer falls on that date, including practice answers.
func calculateFlashcardActivitySummary(today, firstFinishDate string, rows []flashcardActivityDayRow) flashcardActivitySummary {
	days := slices.Clone(rows)
	slices.SortFunc(days, func(a, b flashcardActivityDayRow) int { return strings.Compare(a.Date, b.Date) })
	var result flashcardActivitySummary
	var lastDate time.Time
	var streak, todayUnique int
	for _, day := range days {
		date, err := time.Parse(time.DateOnly, day.Date)
		if err != nil || day.Answers <= 0 || day.Date > today {
			continue
		}
		if date.AddDate(0, 0, -1) != lastDate {
			streak = 0
		}
		streak++
		result.BestStreak = max(result.BestStreak, streak)
		previousTotal := result.LifetimeUnique
		result.LifetimeUnique += day.FirstSeen
		result.Earned = appendFlashcardThresholds(result.Earned, "streak", day.Date, streak-1, streak, flashcardStreakThresholds)
		result.Earned = appendFlashcardThresholds(result.Earned, "volume", day.Date, 0, day.Unique, flashcardVolumeThresholds)
		result.Earned = appendFlashcardThresholds(result.Earned, "total", day.Date, previousTotal, result.LifetimeUnique, flashcardTotalThresholds)
		if result.BestDay == nil || day.Unique > result.BestDay.Unique {
			if result.BestDay != nil && day.Unique >= flashcardRecordMinimum {
				result.Earned = append(result.Earned, flashcardActivityAchievement{ID: "record.day", Kind: "record", Date: day.Date})
			}
			result.BestDay = &flashcardActivityBestDay{Date: day.Date, Unique: day.Unique}
		}
		if day.Date == today {
			todayUnique = day.Unique
		}
		lastDate = date
	}
	if streak > 0 && (lastDate.Format(time.DateOnly) == today || lastDate.AddDate(0, 0, 1).Format(time.DateOnly) == today) {
		result.CurrentStreak = streak
	}
	if firstFinishDate != "" {
		result.Earned = append(result.Earned, flashcardActivityAchievement{ID: "first.finish", Kind: "firstFinish", Date: firstFinishDate})
		slices.SortStableFunc(result.Earned, func(a, b flashcardActivityAchievement) int { return strings.Compare(a.Date, b.Date) })
	}
	result.Next = flashcardActivityNext{
		Streak: nextFlashcardThreshold(result.CurrentStreak, flashcardStreakThresholds),
		Volume: nextFlashcardThreshold(todayUnique, flashcardVolumeThresholds),
		Total:  nextFlashcardThreshold(result.LifetimeUnique, flashcardTotalThresholds),
	}
	result.Achievements = firstFlashcardAchievements(result.Earned)
	return result
}

func appendFlashcardThresholds(earned []flashcardActivityAchievement, kind, date string, before, after int, thresholds []int) []flashcardActivityAchievement {
	for _, threshold := range thresholds {
		if threshold > after {
			break
		}
		if threshold > before {
			earned = append(earned, flashcardActivityAchievement{
				ID: kind + "." + strconv.Itoa(threshold), Kind: kind, Threshold: &threshold, Date: date,
			})
		}
	}
	return earned
}

func nextFlashcardThreshold(current int, thresholds []int) *int {
	for _, threshold := range thresholds {
		if threshold > current {
			return &threshold
		}
	}
	return nil
}

func firstFlashcardAchievements(earned []flashcardActivityAchievement) []flashcardActivityAchievement {
	first := make([]flashcardActivityAchievement, 0)
	seen := make(map[string]bool)
	for _, achievement := range earned {
		if !seen[achievement.ID] {
			first = append(first, achievement)
			seen[achievement.ID] = true
		}
	}
	return first
}
