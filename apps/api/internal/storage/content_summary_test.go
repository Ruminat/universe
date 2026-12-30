package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
)

type indexSQL interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func execIndexSQL(t *testing.T, db indexSQL, query string, args ...any) {
	t.Helper()
	if _, err := db.ExecContext(t.Context(), query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

func indexOwner(t *testing.T, db *sql.DB) string {
	t.Helper()
	var owner string
	if err := db.QueryRowContext(t.Context(), "SELECT "+legacyOwnerID).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	return owner
}

const otherIndexUser = "0123456789abcdef0123456789abcdef"

func readSummary(t *testing.T, db *sql.DB, user string) map[ContentKind]ContentKindSummary {
	t.Helper()
	got, err := NewUniverse(db).ContentSummary(t.Context(), user)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// Compute expectations from the JSON rows in Go, independently of the SQL views.
func checkSourceAndSummary(t *testing.T, db *sql.DB, user string) {
	t.Helper()
	got := readSummary(t, db, user)
	rows, err := db.QueryContext(t.Context(), "SELECT kind,id,body FROM content_items WHERE user_id=? ORDER BY kind,sort_order,id", user)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := rows.Close(); err != nil {
			t.Error(err)
		}
	}()
	counts, cards := map[ContentKind]int{}, map[ContentKind]int{}
	for rows.Next() {
		var kind ContentKind
		var id, body string
		if err := rows.Scan(&kind, &id, &body); err != nil {
			t.Fatal(err)
		}
		expected := 1
		var data map[string]json.RawMessage
		if err := json.Unmarshal([]byte(body), &data); err != nil {
			t.Fatal(err)
		}
		switch kind {
		case Event:
			expected = 0
		case Medicine:
			if _, ok := data["kidney"]; ok {
				expected = 10
			}
		case Catalog:
			var entries []json.RawMessage
			if err := json.Unmarshal(data["entries"], &entries); err != nil {
				t.Fatal(err)
			}
			expected = len(entries)
		}
		at := counts[kind]
		items := got[kind].Items
		if at >= len(items) || items[at].ID != id || items[at].Cards != expected || len(items[at].Version) != 32 {
			t.Fatalf("incorrect ordered card at %s[%d]: %+v", kind, at, items)
		}
		counts[kind]++
		cards[kind] += expected
		if kind == Document {
			cards[kind] = 1
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for kind, s := range got {
		if s.Count != counts[kind] || len(s.Items) != s.Count || s.CardCount != cards[kind] || s.LastUpdated <= 0 || len(s.Version) != 32 {
			t.Fatalf("%s: count=%d len=%d cards=%d, want %d/%d", kind, s.Count, len(s.Items), s.CardCount, counts[kind], cards[kind])
		}
	}
	if err := VerifyContentIndex(t.Context(), db); err != nil {
		t.Fatal(err)
	}
}

func TestContentIndexWrites(t *testing.T) {
	t.Parallel()
	for _, recursive := range []int{0, 1} {
		t.Run(fmt.Sprintf("recursive_triggers_%d", recursive), func(t *testing.T) {
			ctx := t.Context()
			db := schemaDB(t, UniverseSchema)
			owner := indexOwner(t, db)
			execIndexSQL(t, db, "INSERT INTO users(id,email) VALUES(?, 'index@example.test')", otherIndexUser)
			conn, err := db.Conn(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if err := conn.Close(); err != nil {
					t.Error(err)
				}
			}()
			execIndexSQL(t, conn, fmt.Sprintf("PRAGMA recursive_triggers=%d", recursive))
			const put = "INSERT INTO content_items(user_id,kind,id,sort_order,body,revision) VALUES(?,?,?,?,?,1)"
			const replace = "REPLACE INTO content_items(user_id,kind,id,sort_order,body,revision) VALUES(?,?,?,?,?,2)"
			kinds := []ContentKind{Document, Billing, Trip, Event, Medicine, Catalog, Naming, Politics}
			for _, user := range []string{owner, otherIndexUser} {
				for _, kind := range kinds {
					body := "{}"
					switch kind {
					case Catalog:
						body = `{"entries":[{"id":"a","title":"A"},{"id":"b","title":"B"}]}`
					case Medicine:
						body = `{"kidney":{}}`
					}
					for _, id := range []string{"z", "a"} {
						execIndexSQL(t, conn, put, user, kind, id, 1, body)
					}
				}
			}
			checkSourceAndSummary(t, db, owner)
			checkSourceAndSummary(t, db, otherIndexUser)
			other := readSummary(t, db, otherIndexUser)[Catalog]
			before := readSummary(t, db, owner)[Catalog]
			execIndexSQL(t, conn, replace, owner, Catalog, "z", 0, `{"entries":[]}`)
			after := readSummary(t, db, owner)[Catalog]
			if after.Version == before.Version || after.Items[0].ID != "z" || after.Items[0].Version == before.Items[1].Version || !reflect.DeepEqual(after.Items[1], before.Items[0]) {
				t.Fatal("replace failed to invalidate only the replaced group")
			}
			checkSourceAndSummary(t, db, owner)
			execIndexSQL(t, conn, "UPDATE content_items SET revision=revision+1 WHERE user_id=? AND kind='catalog'", owner)
			if readSummary(t, db, owner)[Catalog].Version != after.Version {
				t.Fatal("revision-only update invalidated cache")
			}
			execIndexSQL(t, conn, "UPDATE OR REPLACE content_items SET id='a' WHERE user_id=? AND kind='catalog' AND id='z'", owner)
			checkSourceAndSummary(t, db, owner)
			execIndexSQL(t, conn, "UPDATE content_items SET user_id=?, kind='document', id='moved' WHERE user_id=? AND kind='catalog'", otherIndexUser, owner)
			execIndexSQL(t, conn, "DELETE FROM content_items WHERE user_id=? AND kind='document'", owner)
			checkSourceAndSummary(t, db, owner)
			checkSourceAndSummary(t, db, otherIndexUser)
			if readSummary(t, db, otherIndexUser)[Catalog].Version != other.Version {
				t.Fatal("another account's catalog changed")
			}
		})
	}
}

func TestContentIndexReadersObserveOnlyCommittedVersions(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	ctx := t.Context()
	u := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?, 'catalog','g',0,?,1)", u, `{"entries":[]}`)
	for _, commit := range []bool{false, true} {
		before := readSummary(t, db, u)[Catalog]
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		execIndexSQL(t, tx, "REPLACE INTO content_items VALUES(?, 'catalog','g',1,?,2)", u, `{"entries":[{"id":"a","title":"A"}]}`)
		during := readSummary(t, db, u)[Catalog]
		if during.Version != before.Version || !reflect.DeepEqual(during.Items, before.Items) {
			t.Fatal("reader saw uncommitted write")
		}
		if commit {
			err = tx.Commit()
		} else {
			err = tx.Rollback()
		}
		if err != nil {
			t.Fatal(err)
		}
		after := readSummary(t, db, u)[Catalog]
		records, err := NewUniverse(db).LookupContent(ctx, u, Catalog, []string{"g"})
		if err != nil || len(records) != 1 || records[0].Version != after.Items[0].Version {
			t.Fatalf("lookup disagrees with summary: %v", err)
		}
		if (before.Version != after.Version) != commit || (before.Items[0].Version != after.Items[0].Version) != commit || (after.CardCount == 1) != commit {
			t.Fatal("commit or rollback published the wrong snapshot")
		}
		checkSourceAndSummary(t, db, u)
	}
}

func TestContentIndexUpgradeRepairsOnlyInconsistentGroups(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	db := localDB(t)
	v2 := fstest.MapFS{}
	for _, name := range []string{"001.sql", "002.sql"} {
		path := "migrations/content_index/" + name
		data, err := migrations.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		v2[path] = &fstest.MapFile{Data: data}
	}
	err := transact(ctx, db, func(tx *sql.Tx) error {
		if err := migrateSchema(ctx, tx, UniverseSchema, migrations); err != nil {
			return err
		}
		return migrateDirectory(ctx, tx, v2, "migrations/content_index", "content_index_migrations")
	})
	if err != nil {
		t.Fatal(err)
	}
	u := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO change_log(revision,user_id,entity,entity_id,operation,recorded_at) VALUES(1,?,'document','d','put',12345)", u)
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?,'document','d',0,'{}',1)", u)
	var kindVersion, cardVersion string
	if err := db.QueryRowContext(ctx, "SELECT s.version,c.version FROM content_kind_summary s JOIN content_card_index c USING(user_id,kind)").Scan(&kindVersion, &cardVersion); err != nil {
		t.Fatal(err)
	}
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?,'catalog','g',1,?,2)", u, `{"entries":[]}`)
	execIndexSQL(t, db, "UPDATE content_kind_summary SET item_count=54 WHERE kind='catalog'")
	execIndexSQL(t, db, "INSERT INTO users(id,email) VALUES(?, 'legacy-index@example.test')", otherIndexUser)
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?,'catalog','bad',0,?,1)", otherIndexUser, `{"entries":[null]}`)
	var oldCatalog, oldCard string
	if err := db.QueryRowContext(ctx, "SELECT s.version,c.version FROM content_kind_summary s JOIN content_card_index c USING(user_id,kind) WHERE s.user_id=?", otherIndexUser).Scan(&oldCatalog, &oldCard); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, UniverseSchema); err != nil {
		t.Fatal(err)
	}
	checkSourceAndSummary(t, db, u)
	legacy := readSummary(t, db, otherIndexUser)[Catalog]
	if !legacy.Invalid || legacy.Version == oldCatalog || legacy.Items[0].Version != oldCard {
		t.Fatal("newly detected invalid group did not change just its summary version")
	}
	doc := readSummary(t, db, u)[Document]
	if doc.Version != kindVersion || doc.Items[0].Version != cardVersion || doc.LastUpdated != 12345 {
		t.Fatal("upgrade lost healthy cache versions or historical content time")
	}
	if err := transact(ctx, db, func(tx *sql.Tx) error {
		return migrateDirectory(ctx, tx, v2, "migrations/content_index", "content_index_migrations")
	}); err != nil {
		t.Fatalf("previous release cannot reopen migrated index: %v", err)
	}
	execIndexSQL(t, db, "REPLACE INTO content_items VALUES(?,'catalog','g',1,?,2)", u, `{"entries":[]}`)
	checkSourceAndSummary(t, db, u)
}

func TestContentSummaryReadsOnlyMetadata(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	u := indexOwner(t, db)
	rows, err := db.QueryContext(t.Context(), "EXPLAIN QUERY PLAN "+contentSummarySQL,
		PhrasebookEnabled, u, PhrasebookEnabled, u, u, PhrasebookEnabled, "")
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := rows.Close(); err != nil {
			t.Error(err)
		}
	}()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	text := strings.Join(plan, "\n")
	if strings.Contains(text, "content_items") || !strings.Contains(text, "SEARCH content_invalid_catalog") {
		t.Fatalf("unexpected summary query plan:\n%s", text)
	}
}

func TestContentIndexAuditDetectsDrift(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	ctx := t.Context()
	u := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?, 'catalog','g',1,?,1)", u, `{"entries":[null]}`)
	for _, tc := range []struct{ name, sql string }{
		{"order", "UPDATE content_card_index SET sort_order=9"},
		{"cards", "UPDATE content_card_index SET cards=7"},
		{"missing record", "DELETE FROM content_card_index"},
		{"orphan record", "UPDATE content_card_index SET id='other'"},
		{"group count", "UPDATE content_kind_summary SET item_count=5"},
		{"visible count", "UPDATE content_kind_summary SET card_count=0"},
		{"missing summary", "DELETE FROM content_kind_summary"},
		{"card version", "UPDATE content_card_index SET version='bad'"},
		{"kind version", "UPDATE content_kind_summary SET version='bad'"},
		{"flag", "DELETE FROM content_invalid_catalog"},
		{"orphan flag", "UPDATE content_invalid_catalog SET id='other'"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tx, err := db.BeginTx(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if err := tx.Rollback(); err != nil {
					t.Error(err)
				}
			}()
			execIndexSQL(t, tx, tc.sql)
			var bad int
			if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM content_index_discrepancies WHERE user_id=? AND kind='catalog'", u).Scan(&bad); err != nil || bad != 1 {
				t.Fatalf("undetected corruption: %d %v", bad, err)
			}
		})
	}
	if err := VerifyContentIndex(ctx, db); err != nil {
		t.Fatal(err)
	}
}

func TestMixedContentMutationsAgainstSource(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	u := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO users(id,email) VALUES(?, 'mixed@example.test')", otherIndexUser)
	users := []string{u, otherIndexUser}
	kinds := []ContentKind{Document, Trip, Event, Medicine, Billing, Catalog, Naming, Politics}
	rng := rand.New(rand.NewPCG(42, 73))
	for step := 1; step <= 180; step++ {
		user := users[rng.IntN(len(users))]
		kind := kinds[rng.IntN(len(kinds))]
		id := fmt.Sprintf("item-%d", rng.IntN(4))
		order := rng.IntN(3)
		body := fmt.Sprintf(`{"value":%d}`, step)
		if kind == Medicine && step%2 == 0 {
			body = `{"kidney":{}}`
		}
		if kind == Catalog {
			body = []string{`{"entries":[]}`, `{"entries":[{"id":"a","title":"A"}]}`, `{"entries":[{"id":"a","title":"A"},{"id":"b","title":"B"}]}`}[step%3]
		}
		tx, err := db.BeginTx(t.Context(), nil)
		if err != nil {
			t.Fatal(err)
		}
		switch rng.IntN(5) {
		case 0:
			execIndexSQL(t, tx, "DELETE FROM content_items WHERE user_id=? AND kind=? AND id=?", user, kind, id)
		case 1:
			execIndexSQL(t, tx, "UPDATE content_items SET sort_order=? WHERE user_id=? AND kind=? AND id=?", order, user, kind, id)
		case 2:
			execIndexSQL(t, tx, "REPLACE INTO content_items VALUES(?,?,?,?,?,?)", user, kind, id, order, body, step)
		default:
			execIndexSQL(t, tx, `INSERT INTO content_items VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,kind,id) DO UPDATE SET
			sort_order=excluded.sort_order,body=excluded.body,revision=excluded.revision`, user, kind, id, order, body, step)
		}
		if step%7 == 0 {
			err = tx.Rollback()
		} else {
			err = tx.Commit()
		}
		if err != nil {
			t.Fatal(err)
		}
		if step%10 == 0 {
			for _, owner := range users {
				checkSourceAndSummary(t, db, owner)
			}
		}
	}
}

func TestContentIndexReportsBadRowsAndQueryFailures(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	u := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO content_items VALUES(?,'document','d',0,'{}',1)", u)
	execIndexSQL(t, db, "UPDATE content_kind_summary SET item_count=1.5")
	if err := VerifyContentIndex(t.Context(), db); err == nil {
		t.Fatal("audit accepted a fractional count")
	}
	if _, err := NewUniverse(db).ContentSummary(t.Context(), u); err == nil {
		t.Fatal("returned an unreadable summary")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := VerifyContentIndex(ctx, db); !errors.Is(err, context.Canceled) {
		t.Fatalf("unexpected audit error: %v", err)
	}
	if _, err := NewUniverse(db).ContentSummary(ctx, u); !errors.Is(err, context.Canceled) {
		t.Fatalf("unexpected summary error: %v", err)
	}
}

func TestHeaderIndexFollowsRecordsAndIsolatesAccounts(t *testing.T) {
	t.Parallel()
	db := schemaDB(t, UniverseSchema)
	owner := indexOwner(t, db)
	execIndexSQL(t, db, "INSERT INTO users(id,email) VALUES(?, 'header@example.test')", otherIndexUser)
	const put = "INSERT INTO content_items VALUES(?,?,?,0,?,1)"
	for _, u := range []string{owner, otherIndexUser} {
		execIndexSQL(t, db, put, u, "trip", "trip", `{"title":"Journey","summary":"Preview","from":"2042-01-01","to":null,"drive":"private body marker"}`)
	}
	execIndexSQL(t, db, put, owner, "event", "e", `{"tripId":"trip","item":{"kind":"flight","date":"2042-01-01","arrDate":"2042-01-02","to":"Destination"}}`)
	execIndexSQL(t, db, put, otherIndexUser, "event", "e", `{"tripId":"trip","item":{"kind":"hotel","date":"2042-01-05","to":"2042-01-07"}}`)
	execIndexSQL(t, db, put, owner, "catalog", "c", `{"title":"Group","entries":[{"id":"inner","title":"First","summary":"Short","specs":[{"label":"x","value":"private body marker"}]}]}`)
	summary := readSummary(t, db, owner)
	trip := summary[Trip].Items[0]
	if string(trip.Header) != `{"title":"Journey","summary":"Preview","from":"2042-01-01","to":null,"color":null,"icon":null}` || trip.LastEventDay != "2042-01-02" {
		t.Fatalf("unexpected trip preview: %+v", trip)
	}
	if string(summary[Catalog].Items[0].Header) != `{"title":"Group","entries":[{"id":"inner","title":"First","summary":"Short"}]}` {
		t.Fatalf("unexpected group preview: %+v", summary[Catalog])
	}
	event := summary[Event].Items[0]
	if event.TripID != "trip" || event.LastEventDay != "" || len(event.Header) > 0 {
		t.Fatalf("unexpected event metadata: %+v", event)
	}
	execIndexSQL(t, db, "REPLACE INTO content_items VALUES(?, 'event','e',0,?,2)", owner, `{"tripId":"other","item":{"kind":"event","date":"2042-01-08"}}`)
	moved, other := readSummary(t, db, owner), readSummary(t, db, otherIndexUser)
	if moved[Event].Items[0].TripID != "other" || other[Event].Items[0].TripID != "trip" ||
		moved[Trip].Items[0].LastEventDay != "" || other[Trip].Items[0].LastEventDay != "2042-01-07" {
		t.Fatal("event move did not update just its own trip")
	}
	if err := VerifyContentIndex(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	execIndexSQL(t, db, "UPDATE content_header_index SET header='{}' WHERE kind='catalog'")
	if err := VerifyContentIndex(t.Context(), db); err == nil {
		t.Fatal("audit missed a stale header")
	}
}
