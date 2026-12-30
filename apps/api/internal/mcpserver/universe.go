package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"universe-api/internal/storage"
)

type universeClient struct {
	base  *url.URL
	token string
	http  *http.Client
}

func newUniverseClient(endpoint, token string) (*universeClient, error) {
	base, err := url.Parse(endpoint)
	if err != nil || base.Scheme != "http" || !loopback(base.Hostname()) || base.Port() == "" ||
		base.User != nil || base.Path != "" || base.RawQuery != "" || base.Fragment != "" || base.ForceQuery {
		return nil, errors.New("the Universe URL must be a loopback HTTP origin with an explicit port")
	}
	if token != "" && !validToken(token, "uva_") {
		return nil, errors.New("the legacy Universe agent token is invalid")
	}
	return &universeClient{base: base, token: token, http: &http.Client{
		Timeout: 6 * time.Second,
		Transport: &http.Transport{
			MaxIdleConnsPerHost: 4, MaxConnsPerHost: 8, IdleConnTimeout: time.Minute,
			MaxResponseHeaderBytes: 16 << 10,
		},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

type mcpGrant struct {
	storage.Agent
	Delegation string `json:"delegation"`
}

func (u *universeClient) grant(ctx context.Context, token, scope string) (mcpGrant, error) {
	query := url.Values{}
	if scope != "" {
		query.Set("scope", scope)
	}
	var grant mcpGrant
	err := u.call(ctx, token, http.MethodGet, "/mcp-grant", query, "", nil, &grant)
	if err == nil && (len(grant.ID) != 32 || len(grant.UserID) != 32 || (scope != "" && grant.Delegation == "")) {
		err = errors.New("incomplete Universe grant")
	}
	return grant, err
}

func (u *universeClient) call(ctx context.Context, token, method, path string, query url.Values, idempotencyKey string, payload, output any) error {
	target := *u.base
	target.Path = "/internal/v1" + path
	target.RawQuery = query.Encode()
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil || len(data) > maxRequest {
			return errors.New("the Universe request too large or invalid")
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, target.String(), body)
	if err != nil {
		return errors.New("invalid Universe request")
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if idempotencyKey != "" {
		req.Header.Set("Idempotency-Key", idempotencyKey)
	}
	res, err := u.http.Do(req)
	if err != nil {
		return errors.New("the Universe API unavailable")
	}
	defer func() {
		if res.Body.Close() != nil {
			u.http.CloseIdleConnections()
		}
	}()
	data, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
	if err != nil || len(data) > maxResponse {
		return errors.New("the Universe response is unavailable or exceeds the size limit; use a smaller page")
	}
	switch res.StatusCode {
	case http.StatusOK:
		decoder := json.NewDecoder(bytes.NewReader(data))
		decoder.UseNumber()
		if json.Valid(data) && decoder.Decode(output) == nil {
			return nil
		}
	case http.StatusBadRequest, http.StatusRequestEntityTooLarge:
		return errors.New("the Universe rejected the content or request size")
	case http.StatusNotFound:
		return errors.New("the Universe record not found")
	case http.StatusConflict:
		if strings.HasPrefix(path, "/reader/") {
			return errors.New("content changed while paging. Restart the listing or search without its cursor")
		}
		var result Revision
		if json.Unmarshal(data, &result) == nil && result.Value > 0 {
			return fmt.Errorf("revision conflict: current revision is %d; read again before editing", result.Value)
		}
		return errors.New("the Universe reported a conflicting operation")
	case http.StatusTooManyRequests:
		return errors.New("the Universe rate limited the request; retry later")
	case http.StatusUnauthorized:
		return storage.ErrRevoked
	}
	return errors.New("the Universe API unavailable or the service credential lacks access")
}
