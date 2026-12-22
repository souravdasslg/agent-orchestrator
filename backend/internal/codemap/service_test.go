package codemap

import (
	"context"
	"errors"
	"os/exec"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

type staticResolver struct {
	root string
	name string
}

func (r staticResolver) ResolveCheckout(_ context.Context, _, _ string) (string, string, error) {
	return r.root, r.name, nil
}

func TestServiceBuildWatcherIncrementalRefreshAndHubEvents(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	mustWrite("go.mod", "module example.com/live\n\ngo 1.24\n")
	mustWrite("internal/domain/model.go", "package domain\ntype Task struct{}\n")
	mustWrite("internal/service/work/work.go", "package work\nimport \"example.com/live/internal/domain\"\nfunc Do() domain.Task { return domain.Task{} }\n")
	mustWrite(".github/scripts/tool.py", "print('hi')\n")

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "live-demo"}, WithDebounce(100*time.Millisecond))
	defer svc.Close()

	ch, unsub := svc.Subscribe("proj-live")
	defer unsub()

	ov, err := svc.Overview(ctx, "proj-live", "")
	if err != nil {
		t.Fatalf("Overview: %v", err)
	}
	if ov.Status != "ready" || ov.GoPackages != 2 {
		t.Fatalf("unexpected overview: status=%s goPkgs=%d", ov.Status, ov.GoPackages)
	}
	if len(ov.UnreadFolders) != 1 || ov.UnreadFolders[0].Language != "Python" {
		t.Fatalf("expected 1 unread Python folder, got %+v", ov.UnreadFolders)
	}

	// Drain initial build events.
	drainEvents(ch)

	// Modify a Go file and add a new Go file; watcher should trigger debounced incremental refresh.
	mustWrite("internal/service/work/extra.go", "package work\nfunc Extra() {}\n")

	deadline := time.After(5 * time.Second)
	var sawUpdated bool
	for !sawUpdated {
		select {
		case ev := <-ch:
			if ev.Kind == "updated" && ev.ChangedFiles >= 1 {
				sawUpdated = true
			}
		case <-deadline:
			t.Fatalf("timed out waiting for incremental refresh updated event")
		}
	}

	// Confirm newly added symbol is searchable via FTS5.
	hits, err := svc.Search(ctx, "proj-live", "", "Extra", 10)
	if err != nil || len(hits) == 0 {
		t.Fatalf("expected Extra symbol in search after incremental refresh, got hits=%+v err=%v", hits, err)
	}
}

func TestServiceOverviewCountsNonGoLanguagesAndExcludesTestFolders(t *testing.T) {
	ctx := context.Background()
	packs := registry.RegisteredPacks()
	if len(packs) == 0 {
		t.Fatal("expected at least one registered language pack")
	}
	pack := packs[0]
	ext := pack.Extensions[0]
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	mustWrite("src/core/state"+ext, "// core state\n")
	mustWrite("src/ui/screen"+ext, "// ui screen\n")
	mustWrite("tests/unit/state_check"+ext, "// test file\n")

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "lantern-app"}, WithDebounce(100*time.Millisecond))
	defer svc.Close()

	ov, err := svc.Overview(ctx, "proj-pack", "")
	if err != nil {
		t.Fatalf("Overview: %v", err)
	}
	if ov.GoPackages != 0 || ov.TSFiles != 0 {
		t.Fatalf("expected 0 Go/TS counts on non-Go/TS repo, got go=%d ts=%d", ov.GoPackages, ov.TSFiles)
	}
	if len(ov.LanguageCounts) != 1 || ov.LanguageCounts[0].Language != pack.Name || ov.LanguageCounts[0].Files != 2 {
		t.Fatalf("expected %s language count with 2 non-test files, got %+v", pack.Name, ov.LanguageCounts)
	}
	for _, g := range ov.Groups {
		if g.ID == "tests/unit" {
			t.Fatalf("test folder should be excluded from overview groups: %+v", ov.Groups)
		}
	}
}

func TestServiceCloseWaitsForInFlightRebuildAndRefreshUpdatesGoImports(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	mustWrite("go.mod", "module example.com/race\n\ngo 1.24\n")
	mustWrite("internal/domain/a.go", "package domain\ntype A struct{}\n")
	mustWrite("internal/domain/b.go", "package domain\ntype B struct{}\n")
	mustWrite("internal/service/s.go", "package service\nfunc Run() {}\n")

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "race-demo"}, WithDebounce(50*time.Millisecond))
	ov1, err := svc.Overview(ctx, "proj-race", "")
	if err != nil {
		t.Fatalf("Overview: %v", err)
	}
	if ov1.GoImports != 0 {
		t.Fatalf("expected 0 initial GoImports, got %d", ov1.GoImports)
	}

	// Add a Go import and trigger an incremental refresh directly; GoImports must update.
	mustWrite("internal/service/s.go", "package service\nimport \"example.com/race/internal/domain\"\nfunc Run() domain.A { return domain.A{} }\n")
	entry, _, _, release, err := svc.acquireEntry(ctx, "proj-race", "", false)
	if err != nil {
		t.Fatalf("acquireEntry: %v", err)
	}
	svc.runIncrementalRefresh(ctx, entry)
	release()
	ov2, err := svc.Overview(ctx, "proj-race", "")
	if err != nil {
		t.Fatalf("Overview after refresh: %v", err)
	}
	if ov2.GoImports != 1 {
		t.Fatalf("expected GoImports=1 after incremental refresh, got %d", ov2.GoImports)
	}

	// Concurrent Rebuild, reads, and Close must not race or panic on a closed store.
	var wg sync.WaitGroup
	wg.Add(3)
	go func() {
		defer wg.Done()
		_, _ = svc.Rebuild(ctx, "proj-race", "")
	}()
	go func() {
		defer wg.Done()
		for range 10 {
			_, _ = svc.Overview(ctx, "proj-race", "")
			_, _ = svc.Search(ctx, "proj-race", "", "Run", 5)
		}
	}()
	go func() {
		defer wg.Done()
		for range 10 {
			_, _ = svc.GroupPackages(ctx, "proj-race", "", "internal/service")
		}
	}()
	time.Sleep(5 * time.Millisecond)
	if err := svc.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	wg.Wait()
}

func TestIncrementalRefreshPreservesEdgesRemovesDeletedGoImportsAndCounts(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}

	mustWrite("backend/go.mod", "module example.com/inc/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/domain/item.go", "package domain\nfunc Helper() {}\n")
	mustWrite("backend/internal/service/work/work.go", "package work\nimport \"example.com/inc/backend/internal/domain\"\nfunc Run() { domain.Helper() }\n")
	mustWrite("backend/internal/storage/sqlite/migrations/001.sql", "-- +goose Up\nCREATE TABLE items (id TEXT PRIMARY KEY);\n")
	mustWrite("backend/internal/storage/sqlite/queries/items.sql", "-- name: GetItem :one\nSELECT id FROM items WHERE id = ?;\n")
	mustWrite("backend/internal/storage/sqlite/store/items_store.go", "package store\ntype Store struct{ qr any }\nfunc (s *Store) Load() { _ = s.qr.GetItem() }\n")
	mustWrite("backend/internal/httpd/controllers/items.go", "package controllers\nimport \"github.com/go-chi/chi/v5\"\nfunc Register(r chi.Router) { r.Get(\"/api/v1/items\", listItems) }\nfunc listItems() {}\n")
	mustWrite("frontend/src/renderer/lib/items.ts", "import { apiClient } from './client';\nexport function fetchItems() { return apiClient.GET('/api/v1/items'); }\n")
	mustWrite("frontend/src/renderer/lib/client.ts", "export const apiClient = { GET: (p: string) => p };\n")

	st, err := OpenStore(t.TempDir(), "proj-inc", repo)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := BuildFull(ctx, st, repo, nil); err != nil {
		t.Fatalf("BuildFull: %v", err)
	}

	// Modify work.go, items_store.go, and items.ts (comment-only edit) and run incremental refresh twice.
	for _, marker := range []string{"// edit 1\n", "// edit 2\n"} {
		mustWrite("backend/internal/service/work/work.go", marker+"package work\nimport \"example.com/inc/backend/internal/domain\"\nfunc Run() { domain.Helper() }\n")
		mustWrite("backend/internal/storage/sqlite/store/items_store.go", marker+"package store\ntype Store struct{ qr any }\nfunc (s *Store) Load() { _ = s.qr.GetItem() }\n")
		mustWrite("frontend/src/renderer/lib/items.ts", marker+"import { apiClient } from './client';\nexport function fetchItems() { return apiClient.GET('/api/v1/items'); }\n")
		if _, err := RefreshIncremental(ctx, st, repo, nil); err != nil {
			t.Fatalf("RefreshIncremental: %v", err)
		}
	}

	callEdges, err := st.ListEdges(ctx, "sym:internal/service/work:Run", "sym:internal/domain:Helper", EdgeKindCall)
	if err != nil || len(callEdges) != 1 || callEdges[0].Count != 1 {
		t.Fatalf("expected 1 preserved call edge with count=1, got %+v err=%v", callEdges, err)
	}
	queryEdges, err := st.ListEdges(ctx, "", "query:GetItem", EdgeKindQuery)
	if err != nil || len(queryEdges) != 1 || queryEdges[0].Count != 1 {
		t.Fatalf("expected 1 preserved query edge with count=1, got %+v err=%v", queryEdges, err)
	}
	httpEdges, err := st.ListEdges(ctx, "", "", EdgeKindHTTP)
	if err != nil || len(httpEdges) != 1 || httpEdges[0].Count != 1 {
		t.Fatalf("expected 1 preserved HTTP edge with count=1, got %+v err=%v", httpEdges, err)
	}
	impEdges, err := st.ListEdges(ctx, "pkg:internal/service/work", "pkg:internal/domain", EdgeKindImport)
	if err != nil || len(impEdges) != 1 || impEdges[0].Count != 1 {
		t.Fatalf("expected 1 Go import edge with count=1 (no inflation), got %+v err=%v", impEdges, err)
	}

	// Now remove the Go import from work.go; the orphaned pkg: -> pkg: import edge must disappear.
	mustWrite("backend/internal/service/work/work.go", "package work\nfunc Run() {}\n")
	if _, err := RefreshIncremental(ctx, st, repo, nil); err != nil {
		t.Fatalf("RefreshIncremental after import removal: %v", err)
	}
	impEdgesAfter, err := st.ListEdges(ctx, "pkg:internal/service/work", "pkg:internal/domain", EdgeKindImport)
	if err != nil || len(impEdgesAfter) != 0 {
		t.Fatalf("expected deleted Go import edge to be removed, got %+v err=%v", impEdgesAfter, err)
	}
}

func TestMonorepoDirPathNonGoGroupPackagesAndNodeFocusLine(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}

	mustWrite("backend/go.mod", "module example.com/mono/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/domain/item.go", "package domain\n\n\n\n\nfunc Build() {}\n")
	mustWrite("backend/internal/service/work/work.go", "package work\nimport \"example.com/mono/backend/internal/domain\"\nfunc Run() {\n\tdomain.Build()\n}\n")
	mustWrite("frontend/src/renderer/hooks/useData.ts", "export function useData() { return 1; }\n")
	mustWrite("frontend/src/renderer/components/Badge.tsx", "export function Badge() { return null; }\n")
	mustWrite("frontend/src/renderer/components/Card.tsx", "import { useData } from '../hooks/useData';\nimport { Badge } from './Badge';\nexport function Card() { useData(); return Badge(); }\n")

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "mono"}, WithDebounce(50*time.Millisecond))
	defer svc.Close()

	ov, err := svc.Overview(ctx, "proj-mono", "")
	if err != nil {
		t.Fatalf("Overview: %v", err)
	}
	dirByGroup := map[string]string{}
	for _, g := range ov.Groups {
		dirByGroup[g.ID] = g.DirPath
	}
	if dirByGroup["internal/service"] != "backend/internal/service" {
		t.Fatalf("expected internal/service dirPath=backend/internal/service, got %q", dirByGroup["internal/service"])
	}
	if dirByGroup["renderer/components"] != "frontend/src/renderer/components" {
		t.Fatalf("expected renderer/components dirPath=frontend/src/renderer/components, got %q", dirByGroup["renderer/components"])
	}

	// GroupPackages for non-Go TS group must include imports/below and exclude intra-group self-edges.
	gp, err := svc.GroupPackages(ctx, "proj-mono", "", "renderer/components")
	if err != nil {
		t.Fatalf("GroupPackages(renderer/components): %v", err)
	}
	if len(gp.Packages) != 1 || gp.Packages[0].DirPath != "frontend/src/renderer/components" {
		t.Fatalf("unexpected packages: %+v", gp.Packages)
	}
	if !slices.Contains(gp.Packages[0].Imports, "renderer/hooks") || !slices.Contains(gp.Below, "renderer/hooks") {
		t.Fatalf("expected renderer/hooks in non-Go imports/below, got pkg=%+v below=%v", gp.Packages[0], gp.Below)
	}
	if slices.Contains(gp.Below, "renderer/components") || slices.Contains(gp.Above, "renderer/components") {
		t.Fatalf("intra-group self-edge leaked into above/below: above=%v below=%v", gp.Above, gp.Below)
	}

	// NodeFocus outgoing Calls must keep callee's definition line (line 6), not caller's call-site line (line 4).
	focus, err := svc.NodeFocus(ctx, "proj-mono", "", "sym:internal/service/work:Run")
	if err != nil {
		t.Fatalf("NodeFocus: %v", err)
	}
	if len(focus.Calls) != 1 || focus.Calls[0].Line != 6 {
		t.Fatalf("expected callee Build at line 6, got calls=%+v", focus.Calls)
	}
}

type fakeProjLookup struct {
	projects map[string]domain.ProjectRecord
	sessions map[domain.SessionID]domain.SessionRecord
}

func (f fakeProjLookup) GetProject(_ context.Context, id string) (domain.ProjectRecord, bool, error) {
	p, ok := f.projects[id]
	return p, ok, nil
}
func (f fakeProjLookup) GetSession(_ context.Context, id domain.SessionID) (domain.SessionRecord, bool, error) {
	s, ok := f.sessions[id]
	return s, ok, nil
}

type fakeWatchLookup struct {
	paths map[domain.SessionID][]string
}

func (f fakeWatchLookup) WorkspaceWatchPaths(_ context.Context, id domain.SessionID) ([]string, error) {
	return f.paths[id], nil
}

func TestDaemonCheckoutResolverRejectsCrossProjectSession(t *testing.T) {
	ctx := context.Background()
	store := fakeProjLookup{
		projects: map[string]domain.ProjectRecord{
			"proj-a": {ID: "proj-a", DisplayName: "A", Path: "/repo-a"},
			"proj-b": {ID: "proj-b", DisplayName: "B", Path: "/repo-b"},
		},
		sessions: map[domain.SessionID]domain.SessionRecord{
			"sess-a": {ID: "sess-a", ProjectID: "proj-a"},
			"sess-b": {ID: "sess-b", ProjectID: "proj-b"},
		},
	}
	resolver := DaemonCheckoutResolver{
		Projects:     store,
		SessionStore: store,
		Sessions: fakeWatchLookup{paths: map[domain.SessionID][]string{
			"sess-a": {"/wt-a"},
			"sess-b": {"/wt-b"},
		}},
	}

	got, _, err := resolver.ResolveCheckout(ctx, "proj-a", "sess-a")
	if err != nil || got != "/wt-a" {
		t.Fatalf("ResolveCheckout same project = (%q, %v), want (/wt-a, nil)", got, err)
	}

	_, _, err = resolver.ResolveCheckout(ctx, "proj-a", "sess-b")
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Code != "CODEMAP_CHECKOUT_NOT_FOUND" {
		t.Fatalf("expected CODEMAP_CHECKOUT_NOT_FOUND for cross-project session, got %v", err)
	}
}

func TestServicePendingRefreshTriggersFollowUpAndSharedBuildSurvivesCallerCancel(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	mustWrite("go.mod", "module example.com/follow\n\ngo 1.24\n")
	mustWrite("internal/domain/a.go", "package domain\nfunc Initial() {}\n")

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "follow"}, WithDebounce(50*time.Millisecond))
	defer svc.Close()

	// Cancel request A immediately while request B awaits the same initial build.
	cancelCtx, cancel := context.WithCancel(ctx)
	cancel()
	_, _ = svc.Overview(cancelCtx, "proj-follow", "")
	ov, err := svc.Overview(ctx, "proj-follow", "")
	if err != nil || ov.Status != "ready" {
		t.Fatalf("expected shared build to succeed after cancelled caller, got status=%s err=%v", ov.Status, err)
	}

	// Simulate watcher event arriving while entry is refreshing: pendingRefresh must trigger follow-up refresh.
	ch, unsub := svc.Subscribe("proj-follow")
	defer unsub()
	drainEvents(ch)

	entry, _, _, release, err := svc.acquireEntry(ctx, "proj-follow", "", false)
	if err != nil {
		t.Fatal(err)
	}
	defer release()

	mustWrite("internal/domain/b.go", "package domain\nfunc QueuedSymbol() {}\n")
	entry.mu.Lock()
	entry.status = "refreshing"
	entry.mu.Unlock()
	svc.runIncrementalRefresh(ctx, entry)
	entry.mu.Lock()
	queued := entry.pendingRefresh
	entry.status = "ready"
	entry.mu.Unlock()
	if !queued {
		t.Fatalf("expected pendingRefresh=true when watcher fires while refreshing")
	}

	// Running a refresh now consumes pendingRefresh and indexes QueuedSymbol.
	svc.runIncrementalRefresh(ctx, entry)
	hits, err := svc.Search(ctx, "proj-follow", "", "QueuedSymbol", 5)
	if err != nil || len(hits) == 0 {
		t.Fatalf("expected QueuedSymbol indexed after pending refresh, got hits=%+v err=%v", hits, err)
	}
}

func drainEvents(ch <-chan Event) {
	for {
		select {
		case <-ch:
		default:
			return
		}
	}
}
