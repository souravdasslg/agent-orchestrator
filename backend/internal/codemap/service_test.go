package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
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
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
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
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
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
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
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
	entry, _, err := svc.resolveEntry(ctx, "proj-race", "", false)
	if err != nil {
		t.Fatalf("resolveEntry: %v", err)
	}
	svc.runIncrementalRefresh(ctx, entry)
	ov2, err := svc.Overview(ctx, "proj-race", "")
	if err != nil {
		t.Fatalf("Overview after refresh: %v", err)
	}
	if ov2.GoImports != 1 {
		t.Fatalf("expected GoImports=1 after incremental refresh, got %d", ov2.GoImports)
	}

	// Concurrent Rebuild and Close must not race or panic on a closed store.
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = svc.Rebuild(ctx, "proj-race", "")
	}()
	time.Sleep(5 * time.Millisecond)
	if err := svc.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	<-done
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
