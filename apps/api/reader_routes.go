package main

import (
	"crypto/hmac"
	"encoding/base64"
	"net/http"
	"strings"
	"universe-api/internal/reader"
	"universe-api/internal/storage"
)

func (a *universeAPI) registerReader(routes *http.ServeMux) {
	registerReadRoute(routes, a, "list_sections", readSession.sections)
	registerReadRoute(routes, a, "list_content", readSession.list)
	registerReadRoute(routes, a, "get_content", readSession.get)
	registerReadRoute(routes, a, "search_content", readSession.search)
}

func registerReadRoute[I, O any](routes *http.ServeMux, a *universeAPI, name string, run func(readSession, I) (O, error)) {
	routes.HandleFunc("POST /reader/"+name, func(w http.ResponseWriter, r *http.Request) {
		if !a.authorize(w, r, "read", "universe") {
			return
		}
		var input I
		if err := decodeBody(w, r, 8192, &input, true); err != nil {
			apiError(w, err)
			return
		}
		result, err := run(readSession{ctx: r.Context(), api: a, owner: principal(r).userID}, input)
		if err != nil {
			apiError(w, err)
			return
		}
		writeJSON(w, result)
	})
}

func (s readSession) seal(purpose string, v any) string {
	payload := base64.RawURLEncoding.EncodeToString(readerJSON(v))
	mac := s.api.sessions.hash("universe reader v1\x00" + s.owner + "\x00" + purpose + "\x00" + payload)
	return payload + "." + mac
}

func (s readSession) unseal(purpose, token string, out any) error {
	payload, mac, ok := strings.Cut(token, ".")
	if !ok || len(token) > 4096 || !hmac.Equal([]byte(mac), []byte(s.api.sessions.hash("universe reader v1\x00"+s.owner+"\x00"+purpose+"\x00"+payload))) {
		return storage.ErrInvalid
	}
	data, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return storage.ErrInvalid
	}
	return decodeObject(data, out)
}

type readPosition struct {
	Source     int    `json:"s,omitempty"`
	AfterOrder int    `json:"o"`
	AfterID    string `json:"a,omitempty"`
	Active     string `json:"i,omitempty"`
	Revision   int64  `json:"v,omitempty"`
	Offset     int    `json:"n,omitempty"`
	Walk       []int  `json:"p,omitempty"`
}

func (s readSession) page(input reader.Page, purpose string) (int, readPosition, error) {
	pos := readPosition{AfterOrder: -1}
	size := input.Limit
	if size == 0 {
		size = 5
	}
	if size < 1 {
		return 0, pos, storage.ErrInvalid
	}
	if input.Cursor != "" {
		if err := s.unseal(purpose, input.Cursor, &pos); err != nil {
			return 0, pos, err
		}
	}
	return min(size, 10), pos, nil
}

func (s readSession) sections(input reader.Page) (reader.Sections, error) {
	out := reader.Sections{Items: []reader.Section{}}
	size, pos, err := s.page(input, "sections")
	if err != nil {
		return out, err
	}
	end := min(pos.Offset+size, len(readerSections))
	for _, section := range readerSections[pos.Offset:end] {
		out.Items = append(out.Items, section.info())
	}
	if end < len(readerSections) {
		pos.Offset = end
		out.NextCursor = s.seal("sections", pos)
	}
	return out, nil
}

func (s readSession) get(input reader.Get) (reader.Entity, error) {
	tree, n, err := s.resolve(input.Ref)
	if err != nil {
		return reader.Entity{}, err
	}
	links, err := s.relations(tree, n)
	return reader.Entity{Card: n.card, Parent: n.parent, Fields: n.fields, Collections: n.collections, Relations: links}, err
}

type readSource struct {
	kind             storage.ContentKind
	trip, only, node string
}

func sectionSources(id string, search bool) ([]readSource, error) {
	var sources []readSource
	for _, section := range readerSections {
		if id != "" && section.id != id {
			continue
		}
		for _, m := range section.models {
			kind := storage.ContentKind(m.key)
			if kind.Valid() && (kind != storage.Event || search) {
				sources = append(sources, readSource{kind: kind})
			}
		}
	}
	if len(sources) == 0 {
		return nil, storage.ErrInvalid
	}
	return sources, nil
}

func (s readSession) list(input reader.List) (reader.Cards, error) {
	out := reader.Cards{Items: []reader.Card{}}
	purpose := "list/" + componentID(input.SectionID, input.ParentRef, input.CollectionID)
	size, pos, err := s.page(input.Page, purpose)
	if err != nil {
		return out, err
	}
	var sources []readSource
	switch {
	case input.SectionID != "" && input.ParentRef == "" && input.CollectionID == "":
		sources, err = sectionSources(input.SectionID, false)
	case input.SectionID == "" && input.ParentRef != "" && input.CollectionID != "":
		tree, n, err := s.resolve(input.ParentRef)
		if err != nil {
			return out, err
		}
		if n.loc.Kind == storage.Trip && n.loc.Node == "" && input.CollectionID == "items" {
			sources = []readSource{{kind: storage.Event, trip: n.loc.ID}}
			break
		}
		branch := n.branch(input.CollectionID)
		if branch == nil {
			return out, storage.ErrInvalid
		}
		if input.Cursor != "" && pos.Revision != tree.record.Revision {
			return out, storage.ErrConflict
		}
		end := min(pos.Offset+size, len(branch.rows))
		for i := pos.Offset; i < end; i++ {
			out.Items = append(out.Items, s.child(n, branch, i, true).card)
		}
		if end < len(branch.rows) {
			pos.Offset = end
			pos.Revision = tree.record.Revision
			out.NextCursor = s.seal(purpose, pos)
		}
		return out, nil
	default:
		return out, storage.ErrInvalid
	}
	if err != nil {
		return out, err
	}
	out.NextCursor, err = s.scan(sources, pos, purpose, false, func(n *readNode) bool {
		out.Items = append(out.Items, n.card)
		return len(out.Items) == size
	})
	return out, err
}

func (s readSession) search(input reader.Search) (reader.Hits, error) {
	out := reader.Hits{Items: []reader.Hit{}}
	query := strings.ToLower(strings.TrimSpace(input.Query))
	if query == "" || len(input.Query) > 200 {
		return out, storage.ErrInvalid
	}
	purpose := "search/" + componentID(query, input.SectionID, input.WithinRef)
	size, pos, err := s.page(input.Page, purpose)
	if err != nil {
		return out, err
	}
	var sources []readSource
	if input.WithinRef != "" {
		_, n, err := s.resolve(input.WithinRef)
		if err != nil {
			return out, err
		}
		section, _, _ := readerModel(n.loc.Kind)
		if input.SectionID != "" && input.SectionID != section.id {
			return out, storage.ErrInvalid
		}
		sources = []readSource{{kind: n.loc.Kind, only: n.loc.ID, node: n.loc.Node}}
		if n.loc.Kind == storage.Trip && n.loc.Node == "" {
			sources = append(sources, readSource{kind: storage.Event, trip: n.loc.ID})
		}
	} else {
		sources, err = sectionSources(input.SectionID, true)
		if err != nil {
			return out, err
		}
	}
	out.NextCursor, err = s.scan(sources, pos, purpose, true, func(n *readNode) bool {
		if snippet := matchingSnippet(n, query); snippet != "" {
			out.Items = append(out.Items, reader.Hit{Card: n.card, Snippet: snippet})
		}
		return len(out.Items) == size
	})
	return out, err
}

// Bound work independently of match frequency. A partial record carries its
// revision and an index into its stable preorder traversal. Completed rows use
// the same keyset order as the web API.
func (s readSession) scan(sources []readSource, pos readPosition, purpose string, descend bool, visit func(*readNode) bool) (string, error) {
	const batchSize = 4
	rootsLeft, nodesLeft := 16, 128
	for pos.Source < len(sources) {
		src := sources[pos.Source]
		var batch []storage.Content
		var err error
		if src.only != "" {
			if pos.AfterID == "" {
				item, err := s.api.db.ContentItem(s.ctx, s.owner, src.kind, src.only)
				if err != nil {
					return "", err
				}
				batch = []storage.Content{item}
			}
		} else {
			batch, err = s.api.db.Browse(s.ctx, s.owner, storage.ContentPage{Kind: src.kind, TripID: src.trip, AfterOrder: pos.AfterOrder, AfterID: pos.AfterID, Limit: batchSize})
			if err != nil {
				return "", err
			}
		}
		if pos.Active != "" && (len(batch) == 0 || batch[0].ID != pos.Active || batch[0].Revision != pos.Revision) {
			return "", storage.ErrConflict
		}
		for i, record := range batch {
			tree, err := s.tree(record, !descend)
			if err != nil {
				return "", err
			}
			n, err := s.findNode(tree, src.node)
			if err != nil {
				return "", err
			}
			walk, err := s.resumeWalk(n, pos.Walk)
			if err != nil {
				return "", err
			}
			stop := false
			for {
				if err := s.ctx.Err(); err != nil {
					return "", err
				}
				nodesLeft--
				stop = visit(walk.node()) || nodesLeft == 0
				if !descend || !walk.next(s) {
					break
				}
				if stop {
					pos.Active, pos.Revision, pos.Walk = record.ID, record.Revision, walk.path
					return s.seal(purpose, pos), nil
				}
			}
			pos.Active, pos.Revision, pos.Walk = "", 0, nil
			pos.AfterID, pos.AfterOrder = record.ID, record.SortOrder
			rootsLeft--
			if stop || rootsLeft == 0 {
				if i == len(batch)-1 && (len(batch) < batchSize || src.only != "") {
					pos = readPosition{Source: pos.Source + 1, AfterOrder: -1}
				}
				if pos.Source == len(sources) {
					return "", nil
				}
				return s.seal(purpose, pos), nil
			}
		}
		if src.only != "" || len(batch) < batchSize {
			pos = readPosition{Source: pos.Source + 1, AfterOrder: -1}
		}
	}
	return "", nil
}

// A traversal retains only the ancestors of the current entity. The cursor
// identifies the next child at each level of this exact source revision.
type readWalk struct {
	stack []*readNode
	path  []int
}

func (w *readWalk) node() *readNode { return w.stack[len(w.stack)-1] }
func (s readSession) walkChild(n *readNode, index int) *readNode {
	for _, b := range n.branches {
		// The owner field is searched in full, including matches spanning chunks.
		if b.model.key == "textPart" {
			continue
		}
		if index < len(b.rows) {
			return s.child(n, b, index, false)
		}
		index -= len(b.rows)
	}
	return nil
}

func (s readSession) resumeWalk(root *readNode, path []int) (readWalk, error) {
	w := readWalk{stack: []*readNode{root}, path: path}
	for _, index := range path {
		child := s.walkChild(w.node(), index)
		if child == nil {
			return readWalk{}, storage.ErrConflict
		}
		w.stack = append(w.stack, child)
	}
	return w, nil
}

func (w *readWalk) next(s readSession) bool {
	if child := s.walkChild(w.node(), 0); child != nil {
		w.path = append(w.path, 0)
		w.stack = append(w.stack, child)
		return true
	}
	for len(w.path) > 0 {
		depth := len(w.path) - 1
		w.stack = w.stack[:len(w.stack)-1]
		w.path[depth]++
		if child := s.walkChild(w.node(), w.path[depth]); child != nil {
			w.stack = append(w.stack, child)
			return true
		}
		w.path = w.path[:depth]
	}
	return false
}
