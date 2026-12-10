package controllers_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
)

type testCodemapResolver struct {
	root string
}

func (r testCodemapResolver) ResolveCheckout(_ context.Context, projectID, _ string) (string, string, error) {
	return r.root, projectID, nil
}

func newCodemapTestServer(t *testing.T) (*httptest.Server, *codemap.Service) {
	t.Helper()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("backend/go.mod", "module example.com/testapp/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/domain/item.go", "package domain\ntype Item struct{}\n")
	mustWrite("backend/internal/service/work/work.go", "package work\nimport \"example.com/testapp/backend/internal/domain\"\nfunc Run() domain.Item { return domain.Item{} }\n")
	mustWrite("backend/internal/storage/sqlite/migrations/001.sql", "-- +goose Up\nCREATE TABLE items (id TEXT PRIMARY KEY);\n")
	mustWrite("backend/internal/storage/sqlite/queries/items.sql", "-- name: GetItem :one\nSELECT id FROM items WHERE id = ?;\n")

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	svc := codemap.NewService(t.TempDir(), testCodemapResolver{root: repo}, codemap.WithDebounce(50*time.Millisecond))
	t.Cleanup(func() { _ = svc.Close() })

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Codemap: svc}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	return srv, svc
}

func TestCodemapControllerRoutesThroughRealRouter(t *testing.T) {
	srv, svc := newCodemapTestServer(t)
	base := "/api/v1/projects/demo/codemap"

	// 1. GET overview
	body, status, _ := doRequest(t, srv, http.MethodGet, base, "")
	if status != http.StatusOK {
		t.Fatalf("GET codemap = %d body=%s", status, body)
	}
	var ov codemap.OverviewResponse
	if err := json.Unmarshal(body, &ov); err != nil {
		t.Fatalf("decode overview: %v", err)
	}
	if ov.Status != "ready" || ov.GoPackages != 2 || ov.TablesCount != 1 {
		t.Fatalf("unexpected overview: status=%s goPkgs=%d tables=%d", ov.Status, ov.GoPackages, ov.TablesCount)
	}

	// 2. GET group packages (URL-encoded group with slash)
	grpPath := base + "/groups/" + url.PathEscape("internal/service")
	body, status, _ = doRequest(t, srv, http.MethodGet, grpPath, "")
	if status != http.StatusOK {
		t.Fatalf("GET group = %d body=%s", status, body)
	}
	if !strings.Contains(string(body), "internal/service/work") {
		t.Fatalf("expected internal/service/work in group response: %s", body)
	}

	// 3. GET node focus + 404 for unknown node
	nodePath := base + "/nodes/" + url.PathEscape("sym:internal/service/work:Run")
	body, status, _ = doRequest(t, srv, http.MethodGet, nodePath, "")
	if status != http.StatusOK || !strings.Contains(string(body), `"Run"`) {
		t.Fatalf("GET node = %d body=%s", status, body)
	}
	_, status, _ = doRequest(t, srv, http.MethodGet, base+"/nodes/does-not-exist", "")
	if status != http.StatusNotFound {
		t.Fatalf("expected 404 for missing node, got %d", status)
	}

	// 4. GET data
	body, status, _ = doRequest(t, srv, http.MethodGet, base+"/data", "")
	if status != http.StatusOK || !strings.Contains(string(body), `"items"`) || !strings.Contains(string(body), `"GetItem"`) {
		t.Fatalf("GET data = %d body=%s", status, body)
	}

	// 5. GET search
	body, status, _ = doRequest(t, srv, http.MethodGet, base+"/search?q=GetItem", "")
	if status != http.StatusOK || !strings.Contains(string(body), `"GetItem"`) {
		t.Fatalf("GET search = %d body=%s", status, body)
	}

	// 6. GET trace, changes, crew overlay
	for _, sub := range []string{"/trace?from=x", "/changes", "/crew/job-1"} {
		_, status, _ = doRequest(t, srv, http.MethodGet, base+sub, "")
		if status != http.StatusOK {
			t.Fatalf("GET %s = %d", sub, status)
		}
	}

	// 7. PUT rules (valid + invalid JSON)
	_, status, _ = doRequest(t, srv, http.MethodPut, base+"/rules", `{bad json`)
	if status != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid rules JSON, got %d", status)
	}
	body, status, _ = doRequest(t, srv, http.MethodPut, base+"/rules", `{"rules":[{"glob":"internal/service/**","layer":"core","origin":"user","priority":100}]}`)
	if status != http.StatusOK || !strings.Contains(string(body), `"origin":"user"`) {
		t.Fatalf("PUT rules = %d body=%s", status, body)
	}

	// 8. POST rebuild
	body, status, _ = doRequest(t, srv, http.MethodPost, base+"/rebuild", "")
	if status != http.StatusOK || !strings.Contains(string(body), `"status":"ready"`) {
		t.Fatalf("POST rebuild = %d body=%s", status, body)
	}

	// 9. GET events SSE stream receives ready + live published event
	sseCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(sseCtx, http.MethodGet, srv.URL+base+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET events: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("unexpected SSE response: %d %s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}

	scanner := bufio.NewScanner(resp.Body)
	var sawReady, sawUpdated bool
	published := false
	for scanner.Scan() {
		line := scanner.Text()
		if line == "event: ready" {
			sawReady = true
			if !published {
				published = true
				svc.Hub().Publish(codemap.Event{Kind: "updated", ProjectID: "demo", ChangedFiles: 2})
			}
		}
		if strings.Contains(line, `"changedFiles":2`) {
			sawUpdated = true
			break
		}
	}
	if !sawReady || !sawUpdated {
		t.Fatalf("SSE stream missing events: ready=%v updated=%v", sawReady, sawUpdated)
	}
}
