// universe-api — крошечный бэкенд для сайта Universe.
// Хранит состояние интерфейса (какие блоки свёрнуты) в одном JSON-файле,
// чтобы оно было общим для всех устройств.
//
//	GET   /api/state  → весь объект состояния {"id": true, ...}
//	PATCH /api/state  ← частичный объект; ключи сливаются с сохранёнными
//	GET   /api/v1/cards → список карточек текущего пользователя в режиме БД
//	GET   /api/auth   → 204, если в запросе действующая сессия, иначе 401
//	                    (nginx вызывает его через auth_request перед каждым запросом)
//
// Вход по почте включается через -auth-file или режим БД и переменные окружения.
// Без флагов авторизации вход выключен локально.
package main

import (
	"context"
	"crypto/cipher"
	"encoding/json"
	"errors"
	"flag"
	"io/fs"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"universe-api/internal/statekey"
	"universe-api/internal/storage"
	"universe-api/internal/vaultenvelope"
)

const (
	maxBody = 64 << 10          // 64 КБ на запрос
	maxKeys = statekey.MaxCount // защита от разрастания файла
	maxKey  = statekey.MaxBytes // длина ключа
)

// The production build embeds the commit served by this API.
var (
	releaseRevision    string
	backendReuseMarker string
	// Supplied by the production builder only after the live rollback target has
	// advertised the checksum of migration 010. Older installed builders leave it empty.
	schema010RollbackRevision string
)

func checkReleaseMigration(remote bool, revision, rollback string) error {
	if remote && storage.PhrasebookEnabled && revision != "" && (!hexToken(rollback, 40) || rollback == revision) {
		return errors.New("schema 010 requires a verified compatible previous production release")
	}
	return nil
}

func releaseHealth(w http.ResponseWriter, r *http.Request) {
	if releaseRevision != "" {
		w.Header().Set("X-Universe-API-Release", releaseRevision)
		w.Header().Set("X-Universe-API-Shutdown", "graceful")
		if backendReuseMarker != "" && storage.PhrasebookEnabled {
			w.Header().Set("X-Universe-Backend-Reuse", "1")
			candidate := r.URL.Query().Get("candidate")
			if hexToken(candidate, 40) {
				if marker, err := os.ReadFile(backendReuseMarker); err == nil && string(marker) == candidate+" "+releaseRevision+"\n" {
					w.Header().Set("X-Universe-Ready-Candidate", candidate)
				}
			}
		}
		w.Header().Set("X-Universe-Schema-010", storage.PhrasebookSchemaChecksum())
	}
	writeJSON(w, map[string]string{"status": "ok"})
}

type store struct {
	mu    sync.Mutex
	path  string
	state map[string]bool
}

func cleanState(state map[string]bool) map[string]bool {
	out := make(map[string]bool, len(state))
	for k, v := range state {
		if statekey.Valid(k) {
			out[k] = v
		}
	}
	return out
}

func load(path string) (*store, error) {
	s := &store{path: path, state: map[string]bool{}}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if len(data) > 0 {
		if err := json.Unmarshal(data, &s.state); err != nil {
			return nil, err
		}
		cleaned := cleanState(s.state)
		if len(cleaned) != len(s.state) {
			if err := s.save(cleaned); err != nil {
				return nil, err
			}
		}
		s.state = cleaned
	}
	return s, nil
}

// save пишет атомарно: во временный файл, затем rename.
func (s *store) save(state map[string]bool) error {
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *store) handle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")

	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, s.state)

	case http.MethodPatch:
		var patch map[string]bool
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
		if err := dec.Decode(&patch); err != nil {
			http.Error(w, "ожидается JSON-объект вида {\"id\": true}", http.StatusBadRequest)
			return
		}
		for k := range patch {
			if !statekey.Valid(k) {
				http.Error(w, "недопустимый ключ", http.StatusBadRequest)
				return
			}
		}

		s.mu.Lock()
		defer s.mu.Unlock()
		// Меняем копию: если запрос отклонён или файл не записался, в памяти остаётся то же, что на диске
		next := make(map[string]bool, len(s.state)+len(patch))
		for k, v := range s.state {
			next[k] = v
		}
		for k, v := range patch {
			next[k] = v
		}
		if len(next) > maxKeys {
			http.Error(w, "слишком много ключей", http.StatusRequestEntityTooLarge)
			return
		}
		if err := s.save(next); err != nil {
			log.Print("could not save legacy state")
			http.Error(w, "не удалось сохранить", http.StatusInternalServerError)
			return
		}
		s.state = next
		writeJSON(w, s.state)

	default:
		w.Header().Set("Allow", "GET, PATCH")
		http.Error(w, "метод не поддерживается", http.StatusMethodNotAllowed)
	}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(true)
	if err := enc.Encode(v); err != nil {
		log.Print("could not write JSON response")
	}
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8090", "адрес для прослушивания")
	file := flag.String("file", "state.json", "путь к файлу состояния")
	authFile := flag.String("auth-file", "", "файл сессий входа по почте")
	sqlite := flag.String("sqlite", "", "приватный SQLite-файл Universe")
	turso := flag.Bool("turso", false, "использовать Turso Universe из окружения")
	flag.Parse()

	if err := checkReleaseMigration(*turso, releaseRevision, schema010RollbackRevision); err != nil {
		log.Fatal(err)
	}
	var databaseDrain storage.TursoDrain
	universe, db, err := openUniverse(*sqlite, *turso, &databaseDrain)
	if err != nil {
		log.Fatal(err)
	}

	guard := func(h http.HandlerFunc) http.HandlerFunc { return h }
	auth := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }
	var sessions *sessionAuth
	if *authFile != "" || universe != nil {
		path := *authFile
		if universe != nil {
			path = ""
		}
		sessions, err = newSessionAuth(path, os.Getenv("UNIVERSE_AUTH_EMAIL"), os.Getenv("UNIVERSE_AUTH_ORIGIN"), os.Getenv("UNIVERSE_AUTH_KEY"), os.Getenv("RESEND_API_KEY"), os.Getenv("UNIVERSE_AUTH_FROM"))
		if err != nil {
			log.Fatal(err)
		}
		googleClientID, googleClientSecret, err := loadGoogleCredentials(
			os.Getenv("UNIVERSE_GOOGLE_CLIENT_ID"),
			os.Getenv("UNIVERSE_GOOGLE_CLIENT_SECRET"),
			os.Getenv("UNIVERSE_GOOGLE_CREDENTIALS_FILE"),
		)
		if err != nil {
			log.Fatal(err)
		}
		if err := sessions.configureGoogle(googleClientID, googleClientSecret); err != nil {
			log.Fatal(err)
		}
		if universe != nil {
			sessions.invites = os.Getenv("UNIVERSE_AUTH_INVITES") == "1"
			if err := sessions.configureAdmins(os.Getenv("UNIVERSE_ADMIN_EMAILS")); err != nil {
				log.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			err := sessions.useDatabase(ctx, universe)
			cancel()
			if err != nil {
				log.Fatal("could not bind Universe database to the configured owner")
			}
		}
		guard = sessions.guard
		auth = guard(auth)
	} else {
		log.Printf("проверка авторизации выключена")
	}

	mux := http.NewServeMux()
	if sessions != nil {
		mux.HandleFunc("/api/login/", requestTimeout(sessions.handle, loginRequestTimeout))
		mux.HandleFunc("/login", loginPage)
		mux.HandleFunc("/login.js", loginScript)
		for _, name := range []string{
			"account.js",
			"account-email-delivery.js",
			"account-email-views.js",
			"account-session.js",
			"account-email-code.js",
			"account-settings.js",
			"admin.js",
		} {
			file := "login/" + name
			mux.HandleFunc("/api/login/"+name, func(w http.ResponseWriter, r *http.Request) {
				serveLogin(w, r, file, "application/javascript; charset=utf-8")
			})
		}
		mux.HandleFunc("/api/login/account.css", func(w http.ResponseWriter, r *http.Request) {
			serveLogin(w, r, "login/account.css", "text/css; charset=utf-8")
		})
		mux.HandleFunc("/api/login/login-orbit.webp", func(w http.ResponseWriter, r *http.Request) {
			serveLogin(w, r, "login/login-orbit.webp", "image/webp")
		})
	}
	if universe == nil {
		s, err := load(*file)
		if err != nil {
			log.Fatal("could not load legacy state")
		}
		mux.HandleFunc("/api/state", guard(s.handle))
	} else {
		var key cipher.AEAD
		keyFile := os.Getenv("UNIVERSE_CARDS_KEY_FILE")
		if keyFile != "" {
			key, err = vaultenvelope.ReadKey(keyFile)
			if err != nil {
				log.Fatal("could not read private card encryption key")
			}
		}
		registerUniverseAPI(mux, universe, sessions, key)
		mux.HandleFunc("GET /internal/ready", storage.ReadinessHandler(db, storage.UniverseSchema))
	}
	mux.HandleFunc("/api/auth", requestTimeout(auth, 5*time.Second))
	mux.HandleFunc("/api/health", releaseHealth)

	var handler http.Handler = mux
	if *turso {
		handler = observeRequests(mux, db, slog.Default())
	}
	srv := &http.Server{
		Addr:              *addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	listener, err := net.Listen("tcp", srv.Addr)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("universe-api слушает %s", listener.Addr())
	err = serveAPI(ctx, srv, listener, sessions, 15*time.Second)
	if db != nil {
		if closeErr := databaseDrain.Close(db); closeErr != nil {
			log.Print("could not close Universe database")
		}
	}
	if err != nil {
		log.Fatal(err)
	}
}

func serveAPI(ctx context.Context, server *http.Server, listener net.Listener, sessions *sessionAuth, shutdownTimeout time.Duration) error {
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	var err error
	select {
	case err = <-done:
		err = errors.Join(err, server.Close())
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		err = server.Shutdown(shutdown)
		cancel()
		if err != nil {
			err = errors.Join(err, server.Close())
		}
	}
	if sessions != nil {
		sessions.drainDeliveries()
	}
	return err
}
